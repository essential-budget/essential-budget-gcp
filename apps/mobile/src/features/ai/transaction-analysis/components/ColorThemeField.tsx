import React from 'react';
import {
  IonItem,
  IonSelect,
  IonSelectOption,
  IonIcon,
} from '@ionic/react';
import {
  walletOutline,
  homeOutline,
  restaurantOutline,
  carOutline,
  cafeOutline,
  trendingUpOutline,
  cartOutline,
} from 'ionicons/icons';
import { COLOR_THEMES, type ColorTheme } from '@my-eb-app/shared';
import FieldLabel from '@/core/components/FieldLabel';

interface ColorThemeFieldProps {
  value: ColorTheme;
  onChange: (theme: ColorTheme) => void;
}

const SAMPLE_ICONS = [
  trendingUpOutline, // Income icon
  walletOutline,
  homeOutline,
  restaurantOutline,
  carOutline,
  cafeOutline,
  cartOutline,
];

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

  // Get colors from selected theme (1 income + 6 expense colors)
  const selectedTheme = COLOR_THEMES[value];
  const incomeColors = selectedTheme.incomeColors || [];
  const expenseColors = selectedTheme.examples.slice(0, 6);

  // Combine: first income color, then 6 expense colors
  const sampleColors = [
    incomeColors[0] || expenseColors[0], // Income icon (green)
    ...expenseColors,
  ].slice(0, 7);

  return (
    <>
      <IonItem style={itemStyle}>
        <div style={{ width: '100%' }}>
          <FieldLabel label="Color Theme" stacked />
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '16px',
              width: '100%',
            }}
          >
            <div style={{ flex: '1', minWidth: '0' }}>
              <IonSelect
                interface="alert"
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
            <div
              style={{
                display: 'flex',
                gap: '8px',
                flexShrink: 0,
              }}
            >
              {SAMPLE_ICONS.map((icon, index) => {
                const colorExample = sampleColors[index];
                return (
                  <div
                    key={index}
                    style={{
                      width: '32px',
                      height: '32px',
                      borderRadius: '6px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: colorExample.background,
                      boxShadow: '0 1px 3px rgba(0,0,0,0.12)',
                    }}
                  >
                    <IonIcon
                      icon={icon}
                      style={{
                        fontSize: '18px',
                        color: colorExample.text,
                      }}
                    />
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </IonItem>
    </>
  );
};

export default ColorThemeField;
