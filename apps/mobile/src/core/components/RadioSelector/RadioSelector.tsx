import React from 'react';
import {
  IonRadio,
  IonRadioGroup,
  IonLabel,
  IonItem,
  IonList,
} from '@ionic/react';

import './RadioSelector.scss';

// Radio option type with generic for value
interface RadioOption<T = string> {
  label: string;
  value: T;
}

interface RadioSelectorProps<T = string> {
  options: RadioOption<T>[];
  selectedValue: T;
  onSelectionChange: (value: string) => void;
  direction?: 'horizontal' | 'vertical';
  align?: 'left' | 'center';
  disabled?: boolean;
}

const RadioSelector = <T extends string = string>({
  options,
  selectedValue,
  onSelectionChange,
  direction = 'vertical',
  align = 'center',
  disabled = false,
}: RadioSelectorProps<T>): React.ReactElement => {
  // Handle click on the entire item to select the radio
  const handleItemClick = (value: T) => {
    if (!disabled) {
      onSelectionChange(value);
    }
  };

  return (
    <div className={`radio-selector ${direction} align-${align}`}>
      <IonRadioGroup
        value={selectedValue}
        onIonChange={(e) => onSelectionChange(e.detail.value)}
      >
        <IonList lines="none" className="ion-no-padding">
          {options.map((option, index) => (
            <IonItem
              key={index}
              className="radio-option-item"
              onClick={() => handleItemClick(option.value)}
              button={!disabled}
            >
              <IonRadio
                value={option.value}
                aria-label={option.label}
                justify="start"
                disabled={disabled}
              ></IonRadio>
              <IonLabel className="radio-label">{option.label}</IonLabel>
            </IonItem>
          ))}
        </IonList>
      </IonRadioGroup>
    </div>
  );
};

export default RadioSelector;
