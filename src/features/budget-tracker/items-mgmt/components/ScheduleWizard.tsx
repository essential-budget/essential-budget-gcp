/**
 * A wizard component for creating and editing budget item schedules.
 *
 * Schedule Creation Workflow:
 * 1. Amount Entry
 *    - User enters payment amount in dollars
 *    - Amount is converted to cents for storage
 *
 * 2. Frequency Selection
 *    - User chooses between:
 *      a) "Once": Single occurrence
 *      b) "Every": Recurring schedule
 *
 * 3a. One-time Schedule ("Once" selected):
 *    - User selects a specific date for the payment
 *    - Workflow ends here for one-time schedules
 *
 * 3b. Recurring Schedule ("Every" selected):
 *    - User enters interval number (1-999)
 *    - User selects period type:
 *      a) "Month(s)"
 *      b) "Week(s)"
 *
 * 4a. Monthly Schedule Configuration:
 *    - User selects one or more days of the month (1-31)
 *    - Last three options (29, 30, 31) are labeled as "Last" for months with fewer days
 *    - User selects start date
 *    - User chooses duration:
 *      a) "Forever": No end date
 *      b) "Until": User must select end date
 *
 * 4b. Weekly Schedule Configuration:
 *    - User selects one or more days of the week (Sun-Sat)
 *    - User selects start date
 *    - User chooses duration:
 *      a) "Forever": No end date
 *      b) "Until": User must select end date
 *
 * Schedule Data Mapping:
 * - amt: Amount in cents
 * - rep: true for recurring ("Every"), false for one-time ("Once")
 * - weekly: true for weekly schedule, false for monthly
 * - evy: Interval number for recurring schedules
 * - on: Specific date for one-time schedules
 * - dts: Array of selected days for monthly schedules
 * - dys: Array of selected days for weekly schedules (1=Sunday)
 * - beg: Start date for recurring schedules
 * - hasEnd: true if "Until" selected, false for "Forever"
 * - end: End date if hasEnd is true
 *
 * @example
 * // One-time schedule
 * {
 *   amt: 10000, // $100.00
 *   rep: false,
 *   on: Timestamp // specific date
 * }
 *
 * @example
 * // Monthly schedule (15th and 30th of every 2 months)
 * {
 *   amt: 50000, // $500.00
 *   rep: true,
 *   weekly: false,
 *   evy: 2,
 *   dts: [15, 30],
 *   beg: Timestamp, // start date
 *   hasEnd: true,
 *   end: Timestamp // optional end date
 * }
 *
 * @example
 * // Weekly schedule (every Monday and Friday)
 * {
 *   amt: 7500, // $75.00
 *   rep: true,
 *   weekly: true,
 *   evy: 1,
 *   dys: [2, 6], // Monday=2, Friday=6
 *   beg: Timestamp, // start date
 *   hasEnd: false // runs forever
 * }
 *
 * @param {Object} props - Component props
 * @param {boolean} props.isOpen - Controls visibility of the wizard modal
 * @param {Function} props.onClose - Callback function when wizard is closed
 * @param {Function} props.onSave - Callback function when schedule is saved
 * @param {Schedule} [props.initialSchedule] - Optional existing schedule for editing
 * @returns {JSX.Element} The schedule wizard modal
 */
import React, { useState } from 'react';
import {
  IonContent,
  IonList,
  IonItem,
  IonLabel,
  IonInput,
  IonSelect,
  IonSelectOption,
  IonCheckbox,
  IonDatetimeButton,
  IonModal,
  IonDatetime,
  IonRadioGroup,
  IonRadio,
  IonButton,
  useIonToast,
} from '@ionic/react';
import { Schedule } from '@/features/budget-tracker/types';
import { Timestamp } from 'firebase/firestore';
import { NumberUtils } from '@/core/utils/NumberUtils';
import { useApp } from '@/core/features/app/contexts/AppContext';

interface ScheduleWizardProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (schedule: Schedule) => void;
  // initialSchedule?: Schedule;
}

type FrequencyType = 'once' | 'every';
type PeriodType = 'month' | 'week';
type EndType = 'forever' | 'until';

interface WizardState {
  amount: string;
  frequencyType: FrequencyType;
  // For "every" frequency
  everyCount?: number;
  periodType?: PeriodType;
  // For monthly
  selectedDates?: number[];
  // For weekly
  selectedDays?: number[];
  // Dates
  onDate?: string;
  startDate?: string;
  endType?: EndType;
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

const ScheduleWizard: React.FC<ScheduleWizardProps> = ({
  isOpen,
  onClose,
  onSave,
  // initialSchedule,
}) => {
  const { currency } = useApp();
  const [presentToast] = useIonToast();
  const [state, setState] = useState<WizardState>({
    amount: '0',
    frequencyType: 'every',
    everyCount: 1,
    periodType: 'month',
    selectedDates: [],
    selectedDays: [],
    endType: 'forever',
  });

  // useEffect(() => {
  //   if (initialSchedule) {
  //     setState({
  //       amount: initialSchedule.amt / 100, // Convert cents to dollars for display
  //       frequencyType: initialSchedule.rep ? 'every' : 'once',
  //       everyCount: initialSchedule.evy,
  //       periodType: initialSchedule.weekly ? 'week' : 'month',
  //       selectedDates: initialSchedule.dts,
  //       selectedDays: initialSchedule.dys,
  //       onDate: initialSchedule.on?.toDate().toISOString(),
  //       startDate: initialSchedule.beg?.toDate().toISOString(),
  //       endType: initialSchedule.hasEnd ? 'until' : 'forever',
  //       endDate: initialSchedule.end?.toDate().toISOString(),
  //     });
  //   }
  // }, [initialSchedule]);

  const validateForm = (): boolean => {
    // the amount must be in the correct format for the user's locale
    if (state.amount) {
      const validationMsg = NumberUtils.validateCurrency(
        state.amount,
        currency,
      );
      if (validationMsg) {
        presentToast({
          message: validationMsg,
          color: 'warning',
          duration: 2000,
        });
        return false;
      }
    }

    // frequency of 'once' must have onDate
    if (state.frequencyType === 'once' && !state.onDate) {
      presentToast({
        message: 'Please select a date',
        color: 'warning',
        duration: 2000,
      });
      return false;
    }

    // month period must have date of month selected
    if (state.periodType === 'month' && !state.selectedDates?.length) {
      presentToast({
        message: 'Please select at least one day of the month',
        color: 'warning',
        duration: 2000,
      });
      return false;
    }

    // week period must have day of week selected
    if (state.periodType === 'week' && !state.selectedDays?.length) {
      presentToast({
        message: 'Please select at least one day of the week',
        color: 'warning',
        duration: 2000,
      });
      return false;
    }

    return true;
  };

  const handleSave = () => {
    if (!validateForm()) {
      return;
    }

    const schedule: Schedule = {
      // Convert dollars to cents for storage and calculations with an integer value
      amt: Math.round(NumberUtils.currencyToMinorUnits(state.amount, currency)),
      rep: state.frequencyType === 'every',
    };

    if (state.frequencyType === 'once') {
      if (state.onDate) {
        // Use client timestamp instead of server timestamp
        schedule.on = Timestamp.fromDate(new Date(state.onDate));
      }
    } else {
      schedule.weekly = state.periodType === 'week';
      schedule.evy = state.everyCount;

      if (state.startDate) {
        // Use client timestamp instead of server timestamp
        schedule.beg = Timestamp.fromDate(new Date(state.startDate));
      }

      if (state.endType === 'until' && state.endDate) {
        schedule.hasEnd = true;
        // Use client timestamp instead of server timestamp
        schedule.end = Timestamp.fromDate(new Date(state.endDate));
      }

      if (state.periodType === 'month') {
        schedule.dts = state.selectedDates;
      } else if (state.periodType === 'week') {
        schedule.dys = state.selectedDays;
      }
    }

    onSave(schedule);
  };

  return (
    <IonModal isOpen={isOpen} onDidDismiss={onClose}>
      <IonContent>
        <IonList>
          {/* Amount Field */}
          <IonItem>
            <IonLabel position="stacked">Pay $</IonLabel>
            <IonInput
              type="number"
              value={state.amount}
              onIonInput={(e) =>
                setState((prev) => ({
                  ...prev,
                  amount: e.detail.value ?? '',
                }))
              }
              placeholder="0.00"
            />
          </IonItem>

          {/* Frequency Type */}
          <IonItem>
            <IonLabel>Frequency</IonLabel>
            <IonSelect
              interface="popover"
              value={state.frequencyType}
              onIonChange={(e) =>
                setState((prev) => ({
                  ...prev,
                  frequencyType: e.detail.value,
                }))
              }
            >
              <IonSelectOption value="once">Once</IonSelectOption>
              <IonSelectOption value="every">Every</IonSelectOption>
            </IonSelect>
          </IonItem>

          {/* One-time date picker */}
          {state.frequencyType === 'once' && (
            <IonItem>
              <IonLabel position="stacked">On Date</IonLabel>
              <IonDatetimeButton datetime="onDate" />
              <IonModal keepContentsMounted={true}>
                <IonDatetime
                  id="onDate"
                  presentation="date"
                  value={state.onDate}
                  onIonChange={(e) =>
                    setState((prev) => ({
                      ...prev,
                      onDate: e.detail.value?.toString(),
                    }))
                  }
                />
              </IonModal>
            </IonItem>
          )}

          {/* Recurring schedule fields */}
          {state.frequencyType === 'every' && (
            <>
              {/* Interval input */}
              <IonItem>
                <IonLabel position="stacked">Every</IonLabel>
                <IonInput
                  type="number"
                  min={1}
                  max={999}
                  value={state.everyCount}
                  onIonInput={(e) =>
                    setState((prev) => ({
                      ...prev,
                      everyCount: parseInt(e.detail.value!) || 1,
                    }))
                  }
                />
              </IonItem>

              {/* Period type selection */}
              <IonItem>
                <IonLabel>Period</IonLabel>
                <IonSelect
                  interface="popover"
                  value={state.periodType || 'month'}
                  onIonChange={(e) =>
                    setState((prev) => ({
                      ...prev,
                      periodType: e.detail.value,
                    }))
                  }
                >
                  <IonSelectOption value="month">Month(s)</IonSelectOption>
                  <IonSelectOption value="week">Week(s)</IonSelectOption>
                </IonSelect>
              </IonItem>

              {/* Monthly dates selection */}
              {state.periodType === 'month' && (
                <IonItem>
                  <IonLabel position="stacked">On the dates</IonLabel>
                  <div className="ion-padding-vertical">
                    {MONTH_DAYS.map((day) => (
                      <IonItem
                        key={day.value}
                        lines="none"
                        className="ion-no-padding"
                      >
                        <IonCheckbox
                          value={day.value}
                          checked={state.selectedDates?.includes(day.value)}
                          onIonChange={(e) => {
                            const value = day.value;
                            setState((prev) => ({
                              ...prev,
                              selectedDates: e.detail.checked
                                ? [...(prev.selectedDates || []), value].sort(
                                    (a, b) => a - b,
                                  )
                                : (prev.selectedDates || []).filter(
                                    (d) => d !== value,
                                  ),
                            }));
                          }}
                        >
                          {day.label}
                        </IonCheckbox>
                      </IonItem>
                    ))}
                  </div>
                </IonItem>
              )}

              {/* Weekly days selection */}
              {state.periodType === 'week' && (
                <IonItem>
                  <IonLabel position="stacked">On weekdays</IonLabel>
                  <div className="ion-padding-vertical">
                    {WEEK_DAYS.map((day) => (
                      <IonItem
                        key={day.value}
                        lines="none"
                        className="ion-no-padding"
                      >
                        <IonCheckbox
                          value={day.value}
                          checked={state.selectedDays?.includes(day.value)}
                          onIonChange={(e) => {
                            const value = day.value;
                            setState((prev) => ({
                              ...prev,
                              selectedDays: e.detail.checked
                                ? [...(prev.selectedDays || []), value].sort(
                                    (a, b) => a - b,
                                  )
                                : (prev.selectedDays || []).filter(
                                    (d) => d !== value,
                                  ),
                            }));
                          }}
                        >
                          {day.label}
                        </IonCheckbox>
                      </IonItem>
                    ))}
                  </div>
                </IonItem>
              )}

              {/* Start date */}
              <IonItem>
                <IonLabel position="stacked">From start date</IonLabel>
                <IonDatetimeButton datetime="startDate" />
                <IonModal keepContentsMounted={true}>
                  <IonDatetime
                    id="startDate"
                    presentation="date"
                    value={state.startDate}
                    onIonChange={(e) =>
                      setState((prev) => ({
                        ...prev,
                        startDate: e.detail.value?.toString(),
                      }))
                    }
                  />
                </IonModal>
              </IonItem>

              {/* End type selection */}
              <IonItem>
                <IonLabel>Duration</IonLabel>
                <IonRadioGroup
                  value={state.endType || 'forever'}
                  onIonChange={(e) =>
                    setState((prev) => ({
                      ...prev,
                      endType: e.detail.value,
                    }))
                  }
                >
                  <IonItem lines="none">
                    <IonLabel>Forever</IonLabel>
                    <IonRadio slot="start" value="forever" />
                  </IonItem>
                  <IonItem lines="none">
                    <IonLabel>Until</IonLabel>
                    <IonRadio slot="start" value="until" />
                  </IonItem>
                </IonRadioGroup>
              </IonItem>

              {/* End date */}
              {state.endType === 'until' && (
                <IonItem>
                  <IonLabel position="stacked">End date</IonLabel>
                  <IonDatetimeButton datetime="endDate" />
                  <IonModal keepContentsMounted={true}>
                    <IonDatetime
                      id="endDate"
                      presentation="date"
                      value={state.endDate}
                      onIonChange={(e) =>
                        setState((prev) => ({
                          ...prev,
                          endDate: e.detail.value?.toString(),
                        }))
                      }
                    />
                  </IonModal>
                </IonItem>
              )}
            </>
          )}
        </IonList>

        <div className="ion-padding">
          <IonButton expand="block" onClick={handleSave}>
            Save Schedule
          </IonButton>
          <IonButton expand="block" fill="clear" onClick={onClose}>
            Cancel
          </IonButton>
        </div>
      </IonContent>
    </IonModal>
  );
};

export default ScheduleWizard;
