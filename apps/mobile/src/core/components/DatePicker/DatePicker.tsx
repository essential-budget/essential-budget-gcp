import React, { useId, useRef } from 'react';
import {
  IonDatetimeButton,
  IonModal,
  IonDatetime,
} from '@ionic/react';
import { closeCircleOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import './DatePicker.scss';

interface DatePickerProps {
  value?: string;
  onChange: (value: string | undefined) => void;
  onFocus?: () => void;
  placeholder?: string;
  presentation?: 'date' | 'time' | 'date-time' | 'month' | 'month-year' | 'year';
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
  const modalRef = useRef<any>(null);

  // Use provided min/max or defaults
  const { defaultMin, defaultMax } = getDefaultMinMax();
  const effectiveMin = min ?? defaultMin;
  const effectiveMax = max ?? defaultMax;

  const handleClear = () => {
    onChange(undefined);
  };

  const handleDateChange = (e: CustomEvent) => {
    const newValue = e.detail.value?.toString();
    onChange(newValue);
    
    // Close the modal after date selection
    if (modalRef.current) {
      modalRef.current.dismiss();
    }
  };

  return (
    <div className={`date-picker-container ${className}`} style={style}>
      <IonDatetimeButton
        datetime={datetimeId}
        onFocus={onFocus}
        disabled={disabled}
        className={wide ? 'date-picker-button date-picker-button-wide' : 'date-picker-button'}
      >
        {!value && <span slot="date-target">{placeholder}</span>}
      </IonDatetimeButton>
      
      {value && !disabled && clearable && (
        <span
          className="date-picker-clear-container"
          onMouseEnter={(e) => {
            e.currentTarget.style.backgroundColor = 'var(--ion-color-light)';
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.backgroundColor = 'transparent';
          }}
        >
          <Icon
            ionIcon={closeCircleOutline}
            onClick={handleClear}
            className="date-picker-clear"
          />
        </span>
      )}

      <IonModal ref={modalRef} keepContentsMounted={true}>
        <IonDatetime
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