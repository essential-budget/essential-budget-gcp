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
  /** Current forecast period in months */
  forecastMonths: number;
  /** Called when a forecast period is selected */
  onForecastMonthsChange: (months: number) => void;
}

/**
 * ForecastPeriodMenu - Dialog for selecting forecast period (6 months, 1 year, etc.)
 */
const ForecastPeriodMenu: React.FC<ForecastPeriodMenuProps> = ({
  isOpen,
  onClose,
  forecastMonths,
  onForecastMonthsChange,
}) => {
  const handleSelect = (months: number) => {
    onClose();
    onForecastMonthsChange(months);
  };

  return (
    <StandardModalLayout isOpen={isOpen} onClose={onClose} title="Forecast Period">
      <IonList>
        {FORECAST_OPTIONS.map((option) => (
          <IonItem
            key={option.months}
            button
            onClick={() => handleSelect(option.months)}
            detail={false}
          >
            <IonLabel>{option.label}</IonLabel>
            {forecastMonths === option.months && (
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
