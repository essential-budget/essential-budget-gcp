import React from 'react';
import { IonItem, IonLabel } from '@ionic/react';
import { checkmark } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import { ResponsiveMenu } from '@/core/components/ResponsiveMenu';
import { PlannerHeaderType } from '@my-eb-app/shared/types/budget-tracker';

const HEADER_OPTIONS = [
  { type: PlannerHeaderType.None, label: 'No Headers' },
  { type: PlannerHeaderType.PayPeriod, label: 'Pay Period Headers' },
  { type: PlannerHeaderType.Week, label: 'Week Headers' },
  { type: PlannerHeaderType.Month, label: 'Month Headers' },
  { type: PlannerHeaderType.Quarterly, label: 'Quarterly Headers' },
  { type: PlannerHeaderType.Yearly, label: 'Yearly Headers' },
];

interface HeaderSelectMenuProps {
  /** Whether the menu is open */
  isOpen: boolean;
  /** Called when the menu should close */
  onClose: () => void;
  /** Click event for popover positioning */
  event?: React.MouseEvent | MouseEvent;
  /** Currently selected header type */
  selectedHeaderType?: PlannerHeaderType;
  /** Called when a header type is selected */
  onHeaderTypeChange: (headerType: PlannerHeaderType) => void;
}

/**
 * HeaderSelectMenu - Menu for selecting planner row header type
 */
const HeaderSelectMenu: React.FC<HeaderSelectMenuProps> = ({
  isOpen,
  onClose,
  event,
  selectedHeaderType,
  onHeaderTypeChange,
}) => {
  const handleSelect = (headerType: PlannerHeaderType) => {
    onClose();
    onHeaderTypeChange(headerType);
  };

  return (
    <ResponsiveMenu
      isOpen={isOpen}
      onClose={onClose}
      title="Row Headers"
      event={event}
    >
      {HEADER_OPTIONS.map((option) => (
        <IonItem
          key={option.type}
          button
          onClick={() => handleSelect(option.type)}
          detail={false}
        >
          <IonLabel>{option.label}</IonLabel>
          {selectedHeaderType === option.type && (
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

export default HeaderSelectMenu;
