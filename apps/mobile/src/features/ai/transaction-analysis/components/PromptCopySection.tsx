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

      <IonText>
        <div
          className="ai-model-recommendations"
          style={{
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
    </div>
  );
};
