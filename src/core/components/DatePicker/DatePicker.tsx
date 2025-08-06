import React, { useId } from 'react';
import {
  IonDatetimeButton,
  IonModal,
  IonDatetime,
  IonIcon,
} from '@ionic/react';
import { closeCircle } from 'ionicons/icons';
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
}) => {
  const id = useId();
  const datetimeId = `datepicker-${id}`;

  const handleClear = () => {
    onChange(undefined);
  };

  const handleDateChange = (e: CustomEvent) => {
    const newValue = e.detail.value?.toString();
    onChange(newValue);
  };

  return (
    <div className={`date-picker-container ${className}`}>
      <IonDatetimeButton
        datetime={datetimeId}
        onFocus={onFocus}
        disabled={disabled}
        className="date-picker-button"
      >
        {!value && <span slot="date-target">{placeholder}</span>}
      </IonDatetimeButton>
      
      {value && !disabled && clearable && (
        <IonIcon
          icon={closeCircle}
          onClick={handleClear}
          className="date-picker-clear"
          onMouseEnter={(e) => {
            e.currentTarget.style.backgroundColor = 'var(--ion-color-light)';
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.backgroundColor = 'transparent';
          }}
        />
      )}

      <IonModal keepContentsMounted={true}>
        <IonDatetime
          id={datetimeId}
          presentation={presentation}
          value={value}
          onIonChange={handleDateChange}
        />
      </IonModal>
    </div>
  );
};

export default DatePicker;