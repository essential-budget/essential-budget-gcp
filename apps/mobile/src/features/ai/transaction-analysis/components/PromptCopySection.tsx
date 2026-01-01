import React from 'react';
import { IonText } from '@ionic/react';
import { checkmarkCircleOutline, clipboardOutline } from 'ionicons/icons';
import { IconButton } from '@/core/components/IconButton';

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
        <IconButton
          onClick={onCopy}
          ionIcon={copied ? checkmarkCircleOutline : clipboardOutline}
          ariaLabel={copied ? 'Copied' : 'Copy to clipboard'}
          title={copied ? 'Copied' : 'Copy'}
          style={{
            position: 'absolute',
            top: '8px',
            right: '8px',
            zIndex: 10,
            color: copied ? 'var(--ion-color-success)' : 'var(--ion-color-primary)',
          }}
        />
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
