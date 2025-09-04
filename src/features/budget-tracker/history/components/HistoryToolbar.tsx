import React, { forwardRef, useImperativeHandle } from 'react';
import {
  IonToolbar,
  IonButtons,
  IonButton,
  IonIcon,
} from '@ionic/react';
import {
  eye,
  reorderFourSharp,
  arrowUndoOutline,
  funnel,
} from 'ionicons/icons';
import { HistoryItem } from '@/features/budget-tracker/types';

interface HistoryToolbarProps {
  selectedHistoryItem?: HistoryItem;
  onViewItem?: (item: HistoryItem) => void;
  onUndoItem?: (item: HistoryItem) => void;
  canUndo?: boolean;
}

export interface HistoryToolbarRef {
  handleView: () => void;
}

const HistoryToolbar = forwardRef<HistoryToolbarRef, HistoryToolbarProps>(
  ({ selectedHistoryItem, onViewItem, onUndoItem, canUndo = false }, ref) => {
    const handleView = () => {
      if (selectedHistoryItem && onViewItem) {
        onViewItem(selectedHistoryItem);
      }
    };

    useImperativeHandle(ref, () => ({
      handleView,
    }));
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

        {/* Status Filter Button */}
        <IonButton id="history-status-filter">
          <IonIcon slot="icon-only" icon={funnel} />
        </IonButton>

        {/* View Button */}
        <IonButton
          disabled={!selectedHistoryItem}
          onClick={handleView}
        >
          <IonIcon slot="icon-only" icon={eye} />
        </IonButton>
      </IonButtons>

      {/* Undo Button - on the right side */}
      <IonButtons slot="end">
        <IonButton
          disabled={!selectedHistoryItem || !canUndo}
          onClick={() =>
            onUndoItem && selectedHistoryItem && onUndoItem(selectedHistoryItem)
          }
        >
          <IonIcon slot="icon-only" icon={arrowUndoOutline} />
        </IonButton>
      </IonButtons>
    </IonToolbar>
  );
  }
);

HistoryToolbar.displayName = 'HistoryToolbar';

export default HistoryToolbar;
