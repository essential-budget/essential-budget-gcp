import React, { useId, useRef } from 'react';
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
  locale?: string;
  formatOptions?: any;
  style?: React.CSSProperties;
  wide?: boolean;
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
}) => {
  const id = useId();
  const datetimeId = `datepicker-${id}`;
  const modalRef = useRef<any>(null);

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

      <IonModal ref={modalRef} keepContentsMounted={true}>
        <IonDatetime
          id={datetimeId}
          presentation={presentation}
          value={value}
          onIonChange={handleDateChange}
          locale={locale}
          formatOptions={formatOptions}
        />
      </IonModal>
    </div>
  );
};

export default DatePicker;