import React from 'react';
import { IonButton } from '@ionic/react';

type WorkflowStep = 'input' | 'prompt' | 'paste';

interface ActionButtonsProps {
  step: WorkflowStep;
  isInputReady: boolean;
  isSaveDisabled: boolean;
  effectiveUseIntegratedAI: boolean;
  onAnalyze: () => void;
  onNext: () => void;
  onBack: () => void;
  onSubmit: () => void;
}

/** Step-aware action buttons for the reconciliation workflow. */
export const ActionButtons: React.FC<ActionButtonsProps> = ({
  step,
  isInputReady,
  isSaveDisabled,
  effectiveUseIntegratedAI,
  onAnalyze,
  onNext,
  onBack,
  onSubmit,
}) => {
  if (step === 'input' && isInputReady) {
    return (
      <IonButton
        expand="block"
        onClick={effectiveUseIntegratedAI ? onAnalyze : onNext}
        disabled={isSaveDisabled}
        style={{ marginTop: '2rem' }}
      >
        {effectiveUseIntegratedAI ? 'Analyze' : 'Next'}
      </IonButton>
    );
  }

  if (step === 'prompt') {
    return (
      <div style={{ display: 'flex', gap: '8px', marginTop: '2rem' }}>
        <IonButton fill="outline" onClick={onBack}>
          Back
        </IonButton>
        <IonButton expand="block" onClick={onNext} style={{ flex: 1 }}>
          Next
        </IonButton>
      </div>
    );
  }

  if (step === 'paste') {
    return (
      <div style={{ display: 'flex', gap: '8px', marginTop: '2rem' }}>
        <IonButton fill="outline" onClick={onBack}>
          Back
        </IonButton>
        <IonButton
          expand="block"
          onClick={onSubmit}
          disabled={isSaveDisabled}
          style={{ flex: 1 }}
        >
          Submit
        </IonButton>
      </div>
    );
  }

  return null;
};
