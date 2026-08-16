import React from 'react';
import { IonButton } from '@ionic/react';

interface ActionButtonsProps {
  isInputReady: boolean;
  onAnalyze: () => void;
}

/** Primary action for the reconciliation workflow, shown once input is ready. */
export const ActionButtons: React.FC<ActionButtonsProps> = ({
  isInputReady,
  onAnalyze,
}) => {
  if (!isInputReady) return null;
  return (
    <IonButton expand="block" onClick={onAnalyze} style={{ marginTop: '2rem' }}>
      Analyze
    </IonButton>
  );
};
