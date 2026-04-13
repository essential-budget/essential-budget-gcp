import React from 'react';
import { IonSegment, IonSegmentButton, IonLabel } from '@ionic/react';
import type { ReconciliationMode } from '../hooks/useReconciliation';

interface ReconciliationModeSelectorProps {
  mode: ReconciliationMode;
  onModeChange: (mode: ReconciliationMode) => void;
  availableModes: ReconciliationMode[];
}

/** Mode selector for the ReconciliationDialog. Hidden when only one mode is available. */
export const ReconciliationModeSelector: React.FC<ReconciliationModeSelectorProps> = ({
  mode,
  onModeChange,
  availableModes,
}) => {
  if (availableModes.length <= 1) return null;

  return (
    <IonSegment
      value={mode}
      onIonChange={(e) => onModeChange(e.detail.value as ReconciliationMode)}
      style={{ marginBottom: '1rem' }}
    >
      {availableModes.includes('auto-resolve') && (
        <IonSegmentButton value="auto-resolve">
          <IonLabel>Auto-Resolve Events</IonLabel>
        </IonSegmentButton>
      )}
      {availableModes.includes('compare-budget') && (
        <IonSegmentButton value="compare-budget">
          <IonLabel>Compare Budget</IonLabel>
        </IonSegmentButton>
      )}
    </IonSegment>
  );
};
