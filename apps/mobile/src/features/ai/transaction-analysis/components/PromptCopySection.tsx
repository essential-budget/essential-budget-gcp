import React from 'react';
import {
  IonCard,
  IonCardHeader,
  IonCardTitle,
  IonCardContent,
  IonText,
  IonButton,
  IonIcon,
} from '@ionic/react';
import { arrowBack, checkmarkCircle, copy } from 'ionicons/icons';

interface PromptCopySectionProps {
  generatedPrompt: string;
  copied: boolean;
  onBack: () => void;
  onCopy: () => void;
}

export const PromptCopySection: React.FC<PromptCopySectionProps> = ({
  generatedPrompt,
  copied,
  onBack,
  onCopy,
}) => {
  return (
    <IonCard>
      <IonCardHeader>
        <IonCardTitle>Copy AI Prompt</IonCardTitle>
      </IonCardHeader>
      <IonCardContent>
        <IonText>
          <p>Copy the prompt below and paste it into your AI assistant:</p>
          <div
            className="ai-model-recommendations"
            style={{
              border: '2px solid var(--ion-color-primary)',
              borderRadius: '8px',
              padding: '12px',
              margin: '12px 0',
              background: 'transparent',
            }}
          >
            <p style={{ margin: '0 0 8px 0', fontWeight: 'bold' }}>
              Recommended AI Models:
            </p>
            <ul style={{ margin: '0 0 0 20px', padding: 0 }}>
              <li>
                <strong>
                  <a
                    href="https://gemini.google.com/"
                    target="_blank"
                    rel="noreferrer"
                  >
                    Google Gemini 2.5 Pro
                  </a>
                </strong>
              </li>
              <li>
                <strong>
                  <a href="https://claude.ai/" target="_blank" rel="noreferrer">
                    Anthropic Claude Sonnet 4.5
                  </a>
                </strong>
              </li>
              <li>
                <strong>
                  <a href="https://claude.ai/" target="_blank" rel="noreferrer">
                    Anthropic Claude Opus 4.1
                  </a>
                </strong>
              </li>
            </ul>
            <p
              style={{
                margin: '8px 0 0 0',
                fontSize: '0.9em',
                fontStyle: 'italic',
              }}
            >
              In our testing, these models performed the best at analyzing bank
              transactions and converting them into accurate budgets.
            </p>
          </div>
        </IonText>

        <div
          className="ion-margin-vertical ion-padding"
          style={{
            background: 'var(--ion-color-light)',
            borderRadius: '8px',
            position: 'relative',
          }}
        >
          <pre
            style={{
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
              fontSize: '0.9em',
              maxHeight: '300px',
              overflow: 'auto',
            }}
          >
            {generatedPrompt}
          </pre>
        </div>

        <div className="action-buttons">
          <IonButton fill="outline" onClick={onBack}>
            <IonIcon icon={arrowBack} slot="start" />
            Back
          </IonButton>
          <IonButton onClick={onCopy} color={copied ? 'success' : 'primary'}>
            <IonIcon icon={copied ? checkmarkCircle : copy} slot="start" />
            {copied ? 'Copied!' : 'Copy Prompt'}
          </IonButton>
        </div>
      </IonCardContent>
    </IonCard>
  );
};
