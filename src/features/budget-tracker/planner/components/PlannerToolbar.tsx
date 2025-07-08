import React from 'react';
import { IonToolbar, IonButtons, IonButton, IonIcon } from '@ionic/react';
import {
  pencil,
  trash,
  checkmark,
  checkmarkCircle,
  download,
  reorderFourSharp,
} from 'ionicons/icons';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { ItemEvent } from '@/features/budget-tracker/types';

interface PlannerToolbarProps {
  selectedItemEvent?: ItemEvent;
}

const PlannerToolbar: React.FC<PlannerToolbarProps> = ({
  selectedItemEvent,
}) => {
  const { budgetTrackerService } = useApp();

  return (
    <IonToolbar>
      <IonButtons slot="start">
        {/* Pay Item */}
        <IonButton
          disabled={!selectedItemEvent}
          onClick={() => budgetTrackerService.payItemEvent()}
        >
          <IonIcon slot="icon-only" icon={checkmark} />
        </IonButton>

        {/* Resolve Item */}
        <IonButton
          disabled={!selectedItemEvent}
          onClick={() => budgetTrackerService.resolveItemEvent()}
        >
          <IonIcon slot="icon-only" icon={checkmarkCircle} />
        </IonButton>

        {/* Select Header Type */}
        <IonButton id="header-select">
          <IonIcon slot="icon-only" icon={reorderFourSharp} />
        </IonButton>

        {/* Select Columns */}
        <IonButton id="column-select">
          <IonIcon
            slot="icon-only"
            icon={reorderFourSharp}
            style={{ transform: 'rotate(90deg)' }}
          />
        </IonButton>

        {/* Download */}
        <IonButton id="download-select">
          <IonIcon slot="icon-only" icon={download} />
        </IonButton>
      </IonButtons>

      <IonButtons slot="end">
        {/* Edit */}
        <IonButton disabled={!selectedItemEvent}>
          <IonIcon slot="icon-only" icon={pencil} />
        </IonButton>

        {/* Delete */}
        <IonButton
          disabled={!selectedItemEvent}
          onClick={() =>
            budgetTrackerService.deleteItemEvent(selectedItemEvent!)
          }
        >
          <IonIcon slot="icon-only" icon={trash} />
        </IonButton>
      </IonButtons>
    </IonToolbar>
  );
};

export default PlannerToolbar;
