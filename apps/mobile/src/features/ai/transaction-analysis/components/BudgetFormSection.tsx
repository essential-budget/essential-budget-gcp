import React from 'react';
import { IonItem, IonInput } from '@ionic/react';
import FormError from '@/core/components/FormError';
import { DateUtils } from '@my-eb-app/shared';
import DatePicker from '@/core/components/DatePicker';
import FieldLabel from '@/core/components/FieldLabel';
import ThemeSelectField from './ThemeSelectField';
import IconSetSelectField from './IconSetSelectField';

interface BudgetFormSectionProps {
  mode: 'budget' | 'accounts' | 'planner';
  formData: { name: string; cur: string };
  touched: { name: boolean; cur: boolean };
  isDuplicateName: boolean;
  scheduleStartDate?: string;
  themeId?: string | null;
  iconSetId?: string | null;
  onFormChange: (field: 'name' | 'cur', value: string) => void;
  onFieldBlur: (field: 'name' | 'cur') => void;
  onScheduleStartDateChange?: (date: string) => void;
  onThemeIdChange?: (themeId: string | null) => void;
  onIconSetIdChange?: (iconSetId: string | null) => void;
}

export const BudgetFormSection: React.FC<BudgetFormSectionProps> = ({
  mode,
  formData,
  touched,
  isDuplicateName,
  scheduleStartDate,
  themeId,
  iconSetId,
  onFormChange,
  onFieldBlur,
  onScheduleStartDateChange,
  onThemeIdChange,
  onIconSetIdChange,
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
    return null;
  }

  // Budget mode - show all fields
  return (
    <>
      <div
        style={{
          height: '1px',
          background: 'var(--ion-border-color)',
          margin: '0 0 8px 0',
        }}
      />
      <IonItem style={itemStyle}>
        <div style={{ width: '100%' }}>
          <FieldLabel label="Name" required stacked />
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

      {/* Theme and Icon Set Selection - matches Edit Budget dialog style */}
      <ThemeSelectField
        value={themeId ?? null}
        onChange={(id) => onThemeIdChange?.(id)}
      />

      <IconSetSelectField
        value={iconSetId ?? null}
        onChange={(id) => onIconSetIdChange?.(id)}
      />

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
    </>
  );
};
