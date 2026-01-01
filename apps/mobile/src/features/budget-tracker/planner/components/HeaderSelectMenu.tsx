import React from 'react';
import { IonItem, IonLabel, IonList } from '@ionic/react';
import { checkmarkOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import StandardModalLayout from '@/core/components/StandardModalLayout';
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
  /** Currently selected header type */
  selectedHeaderType?: PlannerHeaderType;
  /** Called when a header type is selected */
  onHeaderTypeChange: (headerType: PlannerHeaderType) => void;
}

/**
 * HeaderSelectMenu - Dialog for selecting planner row header type
 */
const HeaderSelectMenu: React.FC<HeaderSelectMenuProps> = ({
  isOpen,
  onClose,
  selectedHeaderType,
  onHeaderTypeChange,
}) => {
  const handleSelect = (headerType: PlannerHeaderType) => {
    onClose();
    onHeaderTypeChange(headerType);
  };

  return (
    <StandardModalLayout isOpen={isOpen} onClose={onClose} title="Row Headers">
      <IonList>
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

export default HeaderSelectMenu;
