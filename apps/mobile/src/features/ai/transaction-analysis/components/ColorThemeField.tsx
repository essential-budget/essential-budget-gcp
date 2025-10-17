import React from 'react';
import {
  IonItem,
  IonSelect,
  IonSelectOption,
} from '@ionic/react';
import { COLOR_THEMES, type ColorTheme } from '@my-eb-app/shared';
import FieldLabel from '@/core/components/FieldLabel';

interface ColorThemeFieldProps {
  value: ColorTheme;
  onChange: (theme: ColorTheme) => void;
}

const ColorThemeField: React.FC<ColorThemeFieldProps> = ({
  value,
  onChange,
}) => {
  const itemStyle = {
    '--padding-start': '0',
    '--padding-end': '0',
    '--padding-top': '8px',
    '--padding-bottom': '8px',
  };

  return (
    <>
      <IonItem style={itemStyle}>
        <div style={{ width: '100%' }}>
          <FieldLabel label="Color Theme" stacked />
          <IonSelect
            interface="popover"
            value={value}
            onIonChange={(e) => onChange(e.detail.value as ColorTheme)}
            placeholder="Select Color Theme"
          >
            {Object.entries(COLOR_THEMES).map(([key, theme]) => (
              <IonSelectOption key={key} value={key}>
                {theme.name}
              </IonSelectOption>
            ))}
          </IonSelect>
        </div>
      </IonItem>
    </>
  );
};

export default ColorThemeField;
