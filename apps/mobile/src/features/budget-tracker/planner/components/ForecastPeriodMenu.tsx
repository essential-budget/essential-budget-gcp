import React from 'react';
import { IonItem, IonLabel, IonList } from '@ionic/react';
import { checkmarkOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { FORECAST_OPTIONS } from '@/features/budget-tracker/services/state';

interface ForecastPeriodMenuProps {
  /** Whether the menu is open */
  isOpen: boolean;
  /** Called when the menu should close */
  onClose: () => void;
  /** Current forecast period in years */
  forecastYears: number;
  /** Called when a forecast period is selected */
  onForecastYearsChange: (years: number) => void;
}

/**
 * ForecastPeriodMenu - Dialog for selecting forecast period (1 year, 2 years, etc.)
 */
const ForecastPeriodMenu: React.FC<ForecastPeriodMenuProps> = ({
  isOpen,
  onClose,
  forecastYears,
  onForecastYearsChange,
}) => {
  const handleSelect = (years: number) => {
    onForecastYearsChange(years);
  };

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title="Forecast Period"
    >
      <p
        className="ion-padding-horizontal ion-padding-top"
        style={{
          color: 'var(--ion-color-medium)',
          fontSize: '0.875rem',
          margin: 0,
        }}
      >
        Controls how far ahead future events and account balances are
        calculated. A shorter period improves performance.
        <br />
        <br />
        <strong>Note:</strong> History is always available for 5 years in the
        past.
      </p>
      <IonList>
        {FORECAST_OPTIONS.map((option) => (
          <IonItem
            key={option.years}
            button
            onClick={() => handleSelect(option.years)}
            detail={false}
          >
            <IonLabel>{option.label}</IonLabel>
            {forecastYears === option.years && (
              <Icon
                ionIcon={checkmarkOutline}
                slot="end"
                color="var(--ion-color-primary)"
              />
            )}
          </IonItem>
        ))}
      </IonList>
    </StandardModalLayout>
  );
};

export default ForecastPeriodMenu;
