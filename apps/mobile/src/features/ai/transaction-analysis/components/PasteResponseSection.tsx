import React from 'react';
import { IonText, IonTextarea, IonButton, IonIcon } from '@ionic/react';
import { checkmarkCircle, copy } from 'ionicons/icons';
import './PasteResponseSection.scss';

interface PasteResponseSectionProps {
  aiResponse: string;
  validationErrors: string[];
  error: string;
  copied: boolean;
  mode: 'budget' | 'accounts' | 'planner';
  onProcess: () => void;
  onCopyErrors: () => void;
  onResponseChange: (value: string) => void;
}

const placeholder = `{
  "budget": {},
  "accounts": [],
  "categories": [],
  "items": []
}`;
export const PasteResponseSection: React.FC<PasteResponseSectionProps> = ({
  aiResponse,
  validationErrors,
  error,
  copied,
  mode,
  onProcess,
  onCopyErrors,
  onResponseChange,
}) => {
  const getButtonText = () => {
    switch (mode) {
      case 'planner':
        return 'Match Transactions';
      case 'accounts':
        return 'Import Accounts';
      default:
        return 'Create Budget';
    }
  };

  return (
    <div>
      <h2 style={{ marginBottom: '16px' }}>Paste AI Response</h2>
      <IonText>
        <p>Paste the complete response from your AI assistant below:</p>
      </IonText>

      <div
        className="ion-margin-vertical ion-padding"
        style={{
          background: 'var(--ion-color-light)',
          borderRadius: '8px',
          position: 'relative',
        }}
      >
        <IonTextarea
          shape="round"
          className="transaction-textarea"
          placeholder={placeholder}
          value={aiResponse}
          onIonInput={(e) => onResponseChange(e.detail.value || '')}
          rows={10}
          required
          style={{
            fontSize: '0.9em',
            fontFamily: 'monospace',
          }}
        />
      </div>

      {/* Show validation errors inline */}
      {validationErrors.length > 0 && (
        <div className="validation-feedback">
          <IonText color="warning">
            <h4>Almost there! The AI response needs a few adjustments:</h4>
          </IonText>
          <div className="error-list">
            {validationErrors.slice(0, 5).map((err, index) => (
              <IonText key={index} className="error-item">
                <p>• {err}</p>
              </IonText>
            ))}
            {validationErrors.length > 5 && (
              <IonText color="medium">
                <p>...and {validationErrors.length - 5} more issues</p>
              </IonText>
            )}
          </div>
          <IonText color="medium" className="help-text">
            <p>
              <strong>How to fix this:</strong>
            </p>
            <ol>
              <li>Click "Copy All Errors" below</li>
              <li>Go back to your AI chat</li>
              <li>Paste the copied text as a new message</li>
              <li>Copy the AI's corrected response</li>
              <li>Paste it in the box above and try again</li>
            </ol>
          </IonText>
          <IonButton
            size="small"
            fill="outline"
            onClick={onCopyErrors}
            className="copy-errors-button"
          >
            <IonIcon icon={copied ? checkmarkCircle : copy} slot="start" />
            {copied ? 'Copied! Now paste this to your AI' : 'Copy All Errors'}
          </IonButton>
        </div>
      )}

      {/* Show general error inline */}
      {error && !validationErrors.length && (
        <div className="error-feedback">
          <IonText color="warning">
            <p>{error}</p>
          </IonText>
        </div>
      )}
    </div>
  );
};
