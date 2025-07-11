import React from 'react';
import { IonToolbar, IonButtons, IonButton, IonIcon } from '@ionic/react';
import {
  eye,
  reorderFourSharp,
} from 'ionicons/icons';
import { HistoryItem } from '@/features/budget-tracker/types';

interface HistoryToolbarProps {
  selectedHistoryItem?: HistoryItem;
  onViewItem?: (item: HistoryItem) => void;
}

const HistoryToolbar: React.FC<HistoryToolbarProps> = ({
  selectedHistoryItem,
  onViewItem,
}) => {
  return (
    <IonToolbar>
      <IonButtons slot="start">
        {/* Select Header Type */}
        <IonButton id="history-header-select">
          <IonIcon slot="icon-only" icon={reorderFourSharp} />
        </IonButton>

        {/* Select Columns */}
        <IonButton id="history-column-select">
          <IonIcon
            slot="icon-only"
            icon={reorderFourSharp}
            style={{ transform: 'rotate(90deg)' }}
          />
        </IonButton>
      </IonButtons>

      <IonButtons slot="end">
        {/* View */}
        <IonButton 
          disabled={!selectedHistoryItem}
          onClick={() => onViewItem && selectedHistoryItem && onViewItem(selectedHistoryItem)}
        >
          <IonIcon slot="icon-only" icon={eye} />
        </IonButton>
      </IonButtons>
    </IonToolbar>
  );
};

export default HistoryToolbar;