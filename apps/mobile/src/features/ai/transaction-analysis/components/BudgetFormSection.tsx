import React from 'react';
import {
  IonItem,
  IonInput,
  IonList,
} from '@ionic/react';
import FormError from '@/core/components/FormError';
import { getSupportedCurrencies } from '@/core/utils/IntlUtils';
import { type ColorTheme, DateUtils } from '@my-eb-app/shared';
import DatePicker from '@/core/components/DatePicker';
import FieldLabel from '@/core/components/FieldLabel';
import ColorThemeField from './ColorThemeField';

interface BudgetFormSectionProps {
  mode: 'budget' | 'accounts' | 'planner';
  formData: { name: string; cur: string };
  colorTheme: ColorTheme;
  touched: { name: boolean; cur: boolean };
  isDuplicateName: boolean;
  scheduleStartDate?: string;
  onFormChange: (field: 'name' | 'cur', value: string) => void;
  onColorThemeChange: (theme: ColorTheme) => void;
  onFieldBlur: (field: 'name' | 'cur') => void;
  onScheduleStartDateChange?: (date: string) => void;
}

export const BudgetFormSection: React.FC<BudgetFormSectionProps> = ({
  mode,
  formData,
  colorTheme,
  touched,
  isDuplicateName,
  scheduleStartDate,
  onFormChange,
  onColorThemeChange,
  onFieldBlur,
  onScheduleStartDateChange,
}) => {
  const itemStyle = {
    display: 'flex',
    flexDirection: 'column',
    '--padding-start': '0',
    '--padding-end': '0',
    // '--padding-top': '8px',
    '--padding-bottom': '8px',
  };

  if (mode === 'planner') {
    return null;
  }

  if (mode === 'accounts') {
    return (
      <IonList style={{ padding: 0, margin: 0 }}>
        <ColorThemeField value={colorTheme} onChange={onColorThemeChange} />
      </IonList>
    );
  }

  // Budget mode - show all fields
  return (
    <IonList style={{ padding: 0, margin: 0, background: 'transparent' }}>
      <IonItem style={itemStyle}>
        <div style={{ width: '100%' }}>
          <FieldLabel label="Budget Name" required stacked />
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
        </div>
      </IonItem>

      <IonItem style={itemStyle}>
        <div style={{ width: '100%' }}>
          <FieldLabel
            label="Currency"
            info="Due to legal requirements, Essential Budget is currently available only to United States residents and supports USD exclusively. While our platform is designed to support multiple currencies, we must restrict access at this time. We apologize for any inconvenience and hope to expand availability to additional countries in the future."
            infoTriggerId="currency-restriction-info-ai"
            stacked
          />
          <div style={{ padding: '10px 0', fontSize: '16px', color: 'var(--ion-color-medium)' }}>
            {getSupportedCurrencies().find((c) => c.code === formData.cur)?.label} ({formData.cur})
          </div>
        </div>
      </IonItem>

      <ColorThemeField value={colorTheme} onChange={onColorThemeChange} />

      <IonItem style={itemStyle}>
        <div style={{ width: '100%' }}>
          <FieldLabel
            label="Schedule Start Date"
            info="All recurring items will be rescheduled starting from this date"
            infoTriggerId="schedule-info-trigger"
            stacked
          />
          <DatePicker
            value={
              scheduleStartDate ||
              DateUtils.toDateAtNoon(new Date()).toISOString()
            }
            onChange={(value) =>
              onScheduleStartDateChange?.(
                value || DateUtils.toDateAtNoon(new Date()).toISOString(),
              )
            }
            placeholder="Select date"
            clearable={false}
          />
        </div>
      </IonItem>
    </IonList>
  );
};
