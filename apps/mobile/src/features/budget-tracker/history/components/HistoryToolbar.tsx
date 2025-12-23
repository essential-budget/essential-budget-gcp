import React, { forwardRef, useImperativeHandle } from 'react';
import { IonToolbar, IonButtons, IonButton, IonIcon } from '@ionic/react';
import {
  eye,
  reorderFourSharp,
  arrowUndoOutline,
  funnel,
} from 'ionicons/icons';
import { HistoryItem } from '@my-eb-app/shared/types/budget-tracker';

interface HistoryToolbarProps {
  selectedHistoryItem?: HistoryItem;
  onViewItem?: (item: HistoryItem) => void;
  onUndoItem?: (item: HistoryItem) => void;
  canUndo?: boolean;
  onOpenGridSettings?: () => void;
}

export interface HistoryToolbarRef {
  handleView: () => void;
}

const HistoryToolbar = forwardRef<HistoryToolbarRef, HistoryToolbarProps>(
  ({ selectedHistoryItem, onViewItem, onUndoItem, canUndo = false, onOpenGridSettings }, ref) => {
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
          {/* Grid Settings */}
          <IonButton onClick={onOpenGridSettings} title="Grid Settings" aria-label="Grid Settings">
            <IonIcon
              slot="icon-only"
              icon={reorderFourSharp}
              style={{ transform: 'rotate(90deg)' }}
            />
          </IonButton>

          {/* Status Filter Button */}
          <IonButton id="history-status-filter" title="Filter by Status" aria-label="Filter by Status">
            <IonIcon slot="icon-only" icon={funnel} />
          </IonButton>

          {/* View Button */}
          <IonButton disabled={!selectedHistoryItem} onClick={handleView} title="View History Item" aria-label="View History Item">
            <IonIcon slot="icon-only" icon={eye} />
          </IonButton>
        </IonButtons>

        {/* Undo Button - on the right side */}
        <IonButtons slot="end">
          <IonButton
            disabled={!selectedHistoryItem || !canUndo}
            onClick={() =>
              onUndoItem &&
              selectedHistoryItem &&
              onUndoItem(selectedHistoryItem)
            }
            title="Undo Action"
            aria-label="Undo Action"
          >
            <IonIcon slot="icon-only" icon={arrowUndoOutline} />
          </IonButton>
        </IonButtons>
      </IonToolbar>
    );
  },
);

HistoryToolbar.displayName = 'HistoryToolbar';

export default HistoryToolbar;
