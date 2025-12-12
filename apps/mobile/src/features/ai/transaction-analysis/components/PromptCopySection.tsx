import React from 'react';
import { IonText, IonButton, IonIcon } from '@ionic/react';
import { checkmarkCircle, clipboardOutline } from 'ionicons/icons';

interface PromptCopySectionProps {
  generatedPrompt: string;
  copied: boolean;
  onCopy: () => void;
}

export const PromptCopySection: React.FC<PromptCopySectionProps> = ({
  generatedPrompt,
  copied,
  onCopy,
}) => {
  return (
    <div>
      <h2 style={{ marginBottom: '16px' }}>Copy AI Prompt</h2>
      <IonText>
        <p>Copy the prompt below and paste it into your AI assistant:</p>
      </IonText>

      <div
        className="ion-margin-vertical ion-padding"
        style={{
          background: 'var(--ion-color-light)',
          borderRadius: '8px',
          position: 'relative',
        }}
      >
        <IonButton
          onClick={onCopy}
          color={copied ? 'success' : 'primary'}
          fill="clear"
          title="Copy"
          style={{
            position: 'absolute',
            top: '8px',
            right: '8px',
            zIndex: 10,
          }}
        >
          <IonIcon
            slot="icon-only"
            icon={copied ? checkmarkCircle : clipboardOutline}
          />
        </IonButton>
        <pre
          style={{
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-word',
            fontSize: '0.9em',
            maxHeight: '300px',
            overflow: 'auto',
            marginTop: '0',
          }}
        >
          {generatedPrompt}
        </pre>
      </div>
    </div>
  );
};
