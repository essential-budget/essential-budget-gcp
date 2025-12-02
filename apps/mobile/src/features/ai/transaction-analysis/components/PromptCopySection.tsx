import React from 'react';
import { IonText, IonButton, IonIcon } from '@ionic/react';
import {
  checkmarkCircle,
  clipboardOutline,
  warningOutline,
} from 'ionicons/icons';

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
      <div
        style={{
          display: 'flex',
          alignItems: 'flex-start',
          gap: '12px',
          padding: '12px',
          marginBottom: '16px',
          borderRadius: '8px',
          border: '1px solid var(--ion-color-warning)',
        }}
      >
        <IonIcon
          icon={warningOutline}
          style={{
            fontSize: '24px',
            color: 'var(--ion-color-warning-shade)',
            flexShrink: 0,
            marginTop: '2px',
          }}
        />
        <IonText>
          <p
            style={{
              margin: 0,
              fontSize: '0.85em',
              lineHeight: '1.5',
            }}
          >
            <strong>Data Privacy Notice:</strong> When using a third-party AI
            service, you are responsible for choosing a provider you trust with
            your financial data. Review their privacy policy to ensure they do
            not sell your data or use it for AI training purposes.
          </p>
        </IonText>
      </div>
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
