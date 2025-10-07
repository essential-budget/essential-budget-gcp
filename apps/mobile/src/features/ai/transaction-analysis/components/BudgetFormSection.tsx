import React from 'react';
import {
  IonItem,
  IonLabel,
  IonInput,
  IonSelect,
  IonSelectOption,
  IonText,
  IonIcon,
  IonList,
} from '@ionic/react';
import { colorPalette } from 'ionicons/icons';
import FormError from '@/core/components/FormError';
import { getSupportedCurrencies } from '@/core/utils/IntlUtils';
import { COLOR_THEMES, type ColorTheme } from '@my-eb-app/shared';

interface BudgetFormSectionProps {
  mode: 'budget' | 'accounts' | 'planner';
  formData: { name: string; cur: string };
  colorTheme: ColorTheme;
  touched: { name: boolean; cur: boolean };
  isDuplicateName: boolean;
  onFormChange: (field: 'name' | 'cur', value: string) => void;
  onColorThemeChange: (theme: ColorTheme) => void;
  onFieldBlur: (field: 'name' | 'cur') => void;
}

export const BudgetFormSection: React.FC<BudgetFormSectionProps> = ({
  mode,
  formData,
  colorTheme,
  touched,
  isDuplicateName,
  onFormChange,
  onColorThemeChange,
  onFieldBlur,
}) => {
  if (mode !== 'budget') {
    // Only show color theme for non-budget modes
    if (mode === 'planner') {
      return null; // No form fields for planner mode
    }

    return (
      <IonList style={{ padding: 0, margin: 0 }}>
        <IonItem
          lines="none"
          style={{
            '--padding-start': '0',
            '--padding-end': '0',
          }}
        >
          <IonLabel position="stacked" color="medium">
            Color Theme
          </IonLabel>
          <IonSelect
            interface="popover"
            value={colorTheme}
            onIonChange={(e) =>
              onColorThemeChange(e.detail.value as ColorTheme)
            }
            placeholder="Select Color Theme"
          >
            {Object.entries(COLOR_THEMES).map(([key, theme]) => (
              <IonSelectOption key={key} value={key}>
                {theme.name}
              </IonSelectOption>
            ))}
          </IonSelect>
        </IonItem>

        <IonItem
          lines="none"
          style={{
            '--padding-start': '0',
            '--padding-end': '0',
            '--min-height': '32px',
          }}
        >
          <IonText
            color="medium"
            style={{
              fontSize: '0.85em',
              display: 'flex',
              alignItems: 'center',
              width: '100%',
            }}
          >
            <IonIcon
              icon={colorPalette}
              style={{
                marginRight: '8px',
                flexShrink: 0,
              }}
            />
            <span>{COLOR_THEMES[colorTheme].description}</span>
          </IonText>
        </IonItem>
      </IonList>
    );
  }

  // Budget mode - show all fields
  return (
    <IonList style={{ padding: 0, margin: 0, background: 'transparent' }}>
      <IonItem
        lines="none"
        style={{
          '--padding-start': '0',
          '--padding-end': '0',
        }}
      >
        <IonLabel position="stacked" color="medium">
          Budget Name <IonText color="danger">*</IonText>
        </IonLabel>
        <IonInput
          className="no-underline"
          value={formData.name}
          onIonInput={(e) =>
            onFormChange('name', e.detail.value?.slice(0, 50) ?? '')
          }
          onIonBlur={() => onFieldBlur('name')}
          maxlength={50}
          placeholder="Enter budget name"
          required
          autocorrect="off"
          autocapitalize="off"
        />

        <FormError
          message={
            !formData.name.trim()
              ? 'Required'
              : isDuplicateName
                ? `A budget named "${formData.name.trim()}" already exists`
                : ''
          }
          show={touched.name && (!formData.name.trim() || isDuplicateName)}
        />
      </IonItem>

      <IonItem
        lines="none"
        style={{
          '--padding-start': '0',
          '--padding-end': '0',
        }}
      >
        <IonLabel position="stacked" color="medium">
          Currency
        </IonLabel>
        <IonSelect
          interface="popover"
          value={formData.cur}
          onIonChange={(e) => onFormChange('cur', e.detail.value ?? 'USD')}
          placeholder="Select currency"
        >
          {getSupportedCurrencies().map(({ code, label }) => (
            <IonSelectOption key={code} value={code}>
              {label} ({code})
            </IonSelectOption>
          ))}
        </IonSelect>
      </IonItem>

      <IonItem
        lines="none"
        style={{
          '--padding-start': '0',
          '--padding-end': '0',
        }}
      >
        <IonLabel position="stacked" color="medium">
          Color Theme
        </IonLabel>
        <IonSelect
          interface="popover"
          value={colorTheme}
          onIonChange={(e) => onColorThemeChange(e.detail.value as ColorTheme)}
          placeholder="Select Color Theme"
        >
          {Object.entries(COLOR_THEMES).map(([key, theme]) => (
            <IonSelectOption key={key} value={key}>
              {theme.name}
            </IonSelectOption>
          ))}
        </IonSelect>
      </IonItem>

      {/* Color Theme Description */}
      <IonItem
        lines="none"
        style={{
          '--padding-start': '0',
          '--padding-end': '0',
          '--min-height': '32px',
        }}
      >
        <IonText
          color="medium"
          style={{
            fontSize: '0.85em',
            display: 'flex',
            alignItems: 'center',
            width: '100%',
          }}
        >
          <IonIcon
            icon={colorPalette}
            style={{
              marginRight: '8px',
              flexShrink: 0,
            }}
          />
          <span>{COLOR_THEMES[colorTheme].description}</span>
        </IonText>
      </IonItem>
    </IonList>
  );
};
