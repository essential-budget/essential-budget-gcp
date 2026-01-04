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
    onClose();
    onForecastYearsChange(years);
  };

  return (
    <StandardModalLayout isOpen={isOpen} onClose={onClose} title="Forecast Period">
      <p className="ion-padding-horizontal ion-padding-top" style={{ color: 'var(--ion-color-medium)', fontSize: '0.875rem', margin: 0 }}>
        Calculates events through December 31st, {forecastYears} {forecastYears === 1 ? 'year' : 'years'} from now. A shorter period improves performance.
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
