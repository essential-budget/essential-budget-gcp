import React from 'react';
import { IonItem, IonLabel } from '@ionic/react';
import { checkmark } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import { ResponsiveMenu } from '@/core/components/ResponsiveMenu';
import { FORECAST_OPTIONS } from '@/features/budget-tracker/services/state';

interface ForecastPeriodMenuProps {
  /** Whether the menu is open */
  isOpen: boolean;
  /** Called when the menu should close */
  onClose: () => void;
  /** Click event for popover positioning - preferred over triggerId */
  event?: React.MouseEvent | MouseEvent;
  /** @deprecated Use event prop instead. ID of the trigger element for popover positioning */
  triggerId?: string;
  /** Current forecast period in months */
  forecastMonths: number;
  /** Called when a forecast period is selected */
  onForecastMonthsChange: (months: number) => void;
}

/**
 * ForecastPeriodMenu - Menu for selecting forecast period (6 months, 1 year, etc.)
 */
const ForecastPeriodMenu: React.FC<ForecastPeriodMenuProps> = ({
  isOpen,
  onClose,
  event,
  triggerId,
  forecastMonths,
  onForecastMonthsChange,
}) => {
  const handleSelect = (months: number) => {
    onClose();
    onForecastMonthsChange(months);
  };

  return (
    <ResponsiveMenu
      isOpen={isOpen}
      onClose={onClose}
      title="Forecast Period"
      event={event}
      triggerId={triggerId}
    >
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
              ionIcon={checkmark}
              slot="end"
              color="var(--ion-color-primary)"
            />
          )}
        </IonItem>
      ))}
    </ResponsiveMenu>
  );
};

export default ForecastPeriodMenu;
