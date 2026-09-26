import React, { useId, useRef } from 'react';
import { IonDatetimeButton, IonModal, IonDatetime } from '@ionic/react';
import { closeCircleOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import './DatePicker.scss';

interface DatePickerProps {
  value?: string;
  onChange: (value: string | undefined) => void;
  onFocus?: () => void;
  placeholder?: string;
  presentation?:
    | 'date'
    | 'time'
    | 'date-time'
    | 'month'
    | 'month-year'
    | 'year';
  disabled?: boolean;
  className?: string;
  clearable?: boolean;
  locale?: string;
  formatOptions?: any;
  style?: React.CSSProperties;
  wide?: boolean;
  /** Minimum selectable date (ISO string). Defaults to Jan 1 of 5 years ago. */
  min?: string;
  /** Maximum selectable date (ISO string). Defaults to 5 years from today. */
  max?: string;
}

// Generate default min/max dates (5 years in past from Jan 1, 5 years in future from today)
const getDefaultMinMax = () => {
  const today = new Date();
  const currentYear = today.getFullYear();
  const futureDate = new Date(today);
  futureDate.setFullYear(futureDate.getFullYear() + 5);

  return {
    defaultMin: `${currentYear - 5}-01-01`,
    defaultMax: futureDate.toISOString().split('T')[0],
  };
};

/**
 * Host class `ion-datetime` carries while its month/year wheels are open over
 * a `date` / `date-time` calendar. Internal and undocumented: it is set in
 * `render()` of `@ionic/core` `components/ion-datetime.js` (Ionic 8.7.5) as
 * `'month-year-picker-open': showMonthAndYear && !isMonthAndYearPresentation`.
 * `DatePicker.ionicPin.test.ts` fails in CI if an Ionic upgrade drops it.
 */
export const MONTH_YEAR_PICKER_OPEN_CLASS = 'month-year-picker-open';

/**
 * Whether an `ionChange` is the user browsing months and years rather than
 * picking a date. Without default buttons, Ionic confirms on every wheel
 * change (`setActiveParts` -> `confirm()` in the same file), so each scroll of
 * the month or year wheel emits `ionChange` with a date the user never chose
 * (ionic-framework #27223). Those arrive while the wheels are open.
 */
export function isMonthYearNavigation(event: Event): boolean {
  const target = event.target;
  return (
    target instanceof Element &&
    target.classList.contains(MONTH_YEAR_PICKER_OPEN_CLASS)
  );
}

const DatePicker: React.FC<DatePickerProps> = ({
  value,
  onChange,
  onFocus,
  placeholder = 'NONE',
  presentation = 'date',
  disabled = false,
  className = '',
  clearable = true,
  locale,
  formatOptions,
  style,
  wide = false,
  min,
  max,
}) => {
  const id = useId();
  const datetimeId = `datepicker-${id}`;
  const modalRef = useRef<HTMLIonModalElement>(null);
  const datetimeRef = useRef<HTMLIonDatetimeElement>(null);
  // Set when a day tap commits, so the dismiss that follows keeps the new
  // value instead of restoring the old one.
  const committedRef = useRef(false);

  // Use provided min/max or defaults
  const { defaultMin, defaultMax } = getDefaultMinMax();
  const effectiveMin = min ?? defaultMin;
  const effectiveMax = max ?? defaultMax;

  const handleClear = () => {
    onChange(undefined);
  };

  // One tap on a day commits and closes, as it always has (R008, L8). Browsing
  // with the month/year wheels never commits or closes. Accepted edge: closing
  // the wheels before a scroll settles lets Ionic's late `ionChange` arrive
  // without the class, which commits the value the wheel landed on.
  const handleDateChange = (e: CustomEvent) => {
    if (isMonthYearNavigation(e)) {
      return;
    }
    committedRef.current = true;
    onChange(e.detail.value?.toString());
    void modalRef.current?.dismiss();
  };

  // Closed without a day tap (backdrop, Escape, back gesture): the wheels
  // already moved the element's own value, and the field button reads it, so
  // put back the value the form holds. `reset` also returns the calendar's
  // highlighted day and visible month to it; setting `value` alone does not.
  const handleDidDismiss = async () => {
    if (committedRef.current) {
      committedRef.current = false;
      return;
    }
    const datetime = datetimeRef.current;
    if (datetime) {
      datetime.value = value;
      await datetime.reset(value);
    }
  };

  return (
    <div className={`date-picker-container ${className}`} style={style}>
      <IonDatetimeButton
        datetime={datetimeId}
        onFocus={onFocus}
        disabled={disabled}
        className={
          wide
            ? 'date-picker-button date-picker-button-wide'
            : 'date-picker-button'
        }
      >
        {!value && <span slot="date-target">{placeholder}</span>}
      </IonDatetimeButton>

      {value && !disabled && clearable && (
        <span className="date-picker-clear-container" onClick={handleClear}>
          <Icon ionIcon={closeCircleOutline} className="date-picker-clear" />
        </span>
      )}

      <IonModal
        ref={modalRef}
        keepContentsMounted={true}
        onDidDismiss={handleDidDismiss}
      >
        <IonDatetime
          ref={datetimeRef}
          id={datetimeId}
          presentation={presentation}
          value={value}
          onIonChange={handleDateChange}
          locale={locale}
          formatOptions={formatOptions}
          min={effectiveMin}
          max={effectiveMax}
        />
      </IonModal>
    </div>
  );
};

export default DatePicker;
