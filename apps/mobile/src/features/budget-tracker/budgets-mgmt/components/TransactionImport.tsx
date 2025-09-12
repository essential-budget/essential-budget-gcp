import React, { useState } from 'react';
import {
  IonButton,
  IonCard,
  IonCardContent,
  IonCardHeader,
  IonCardTitle,
  IonIcon,
  IonTextarea,
  IonText,
  IonSpinner,
  IonSelect,
  IonSelectOption,
  IonLabel,
} from '@ionic/react';
import { clipboard, copy, checkmarkCircle, arrowBack, colorPalette } from 'ionicons/icons';
import type { ValidatedBackupData } from '@/services/BackupValidationSchema';
import { 
  TransactionAnalysisService, 
  COLOR_THEMES,
  type ColorTheme 
} from '../../services/TransactionAnalysisService';
import './TransactionImport.scss';

interface TransactionImportProps {
  onTransactionsAnalyzed: (backup: ValidatedBackupData) => void;
  onSkip: () => void;
}

export const TransactionImport: React.FC<TransactionImportProps> = ({
  onTransactionsAnalyzed,
  onSkip,
}) => {
  const [step, setStep] = useState<'input' | 'prompt' | 'paste'>('input');
  const [transactionText, setTransactionText] = useState('');
  const [generatedPrompt, setGeneratedPrompt] = useState('');
  const [aiResponse, setAiResponse] = useState('');
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  const [validationErrors, setValidationErrors] = useState<string[]>([]);
  const [colorTheme, setColorTheme] = useState<ColorTheme>('vibrant');

  const service = TransactionAnalysisService.getInstance();

  const handleGeneratePrompt = () => {
    if (!transactionText.trim()) {
      setError('Please paste your transactions first');
      return;
    }

    const prompt = service.generateAnalysisPrompt(transactionText, colorTheme);
    setGeneratedPrompt(prompt);
    setError(''); // Clear any previous errors
    setStep('prompt');
  };

  const handleCopyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(generatedPrompt);
      setCopied(true);
      setTimeout(() => setCopied(false), 3000);
      setTimeout(() => setStep('paste'), 1500);
    } catch (err) {
      setError('Failed to copy to clipboard. Please select and copy manually.');
    }
  };

  const handleProcessResponse = () => {
    // Clear previous errors
    setError('');
    setValidationErrors([]);
    
    const result = service.validateAIResponse(aiResponse);

    if (!result.data) {
      if (result.errors && result.errors.length > 0) {
        setValidationErrors(result.errors);
      } else {
        setError(
          'The AI response doesn\'t appear to be in the correct format. Please make sure it\'s a valid JSON object.',
        );
      }
      return;
    }

    if (!result.data.items || result.data.items.length === 0) {
      setError('No budget items were found. Please check that the AI generated items for your budget.');
      return;
    }

    onTransactionsAnalyzed(result.data);
  };

  const handleCopyErrors = async () => {
    const errorText = `The budget JSON you generated has some validation errors. Please fix these issues and generate a corrected version:

VALIDATION ERRORS:
${validationErrors.map((err, index) => `${index + 1}. ${err}`).join('\n')}

REMINDERS:
- ALL amounts must be integers in cents (multiply dollar amounts by 100)
- ALL items MUST have a schedule object with at least an "amt" field
- For one-time payments: set rep=false and include "on" date field
- For recurring payments: set rep=true with appropriate schedule fields
- Dates should be in ISO format (YYYY-MM-DD)
- The start date for recurring items will be auto-corrected if needed

Please generate the complete corrected JSON object that validates against the schema.`;
    
    try {
      await navigator.clipboard.writeText(errorText);
      setCopied(true);
      setTimeout(() => setCopied(false), 3000);
    } catch (err) {
      setError('Failed to copy errors to clipboard.');
    }
  };

  return (
    <div
      className={`transaction-import ${step === 'input' ? 'input-step' : ''}`}
    >
      {step === 'input' && (
        <IonCard>
          <IonCardHeader>
            <IonCardTitle>Import Bank Transactions</IonCardTitle>
          </IonCardHeader>
          <IonCardContent>
            <div className="left-column">
              <IonText className="intro-text">
                <p>
                  Paste your bank transactions below to automatically create a
                  forward-looking budget with AI assistance.
                </p>
                <p className="tip">
                  <strong>💡 Tip:</strong> Include 2-3 months of transactions for better accuracy. 
                  The AI will detect recurring patterns and ignore one-time purchases.
                </p>
              </IonText>
              <div className="source-list">
                <IonText>
                  <p>You can copy transactions from:</p>
                  <ul>
                    <li>Your online banking (select 2-3 months)</li>
                    <li>Downloaded bank statements (CSV/PDF)</li>
                    <li>Any text format with dates and amounts</li>
                  </ul>
                  <p className="note">
                    The AI will identify recurring expenses like rent, subscriptions, 
                    and regular shopping to build your future budget.
                  </p>
                </IonText>
              </div>
            </div>

            <div className="right-column">
              {/* Color Theme Selector - above textarea */}
              <div className="color-theme-section" style={{ 
                display: 'flex', 
                alignItems: 'center', 
                gap: '12px',
                marginBottom: '12px'
              }}>
                <IonSelect
                  value={colorTheme}
                  onIonChange={(e) => setColorTheme(e.detail.value as ColorTheme)}
                  interface="popover"
                  placeholder="Select Color Theme"
                  style={{ 
                    minWidth: '110px',
                    width: 'auto',
                    flex: '0 0 auto'
                  }}
                >
                  {Object.entries(COLOR_THEMES).map(([key, theme]) => (
                    <IonSelectOption key={key} value={key}>
                      {theme.name}
                    </IonSelectOption>
                  ))}
                </IonSelect>
                
                <IonText color="medium" style={{ fontSize: '0.9em' }}>
                  <p style={{ margin: 0 }}>
                    <IonIcon icon={colorPalette} style={{ marginRight: '4px', verticalAlign: 'middle' }} />
                    {COLOR_THEMES[colorTheme].description}
                  </p>
                </IonText>
              </div>
              
              <IonTextarea
                shape="round"
                className="transaction-textarea"
                placeholder="Paste your transactions here...

Example:
10/15/2024  STREAMING-SVC  -15.99
10/14/2024  PAYROLL DEPOSIT  +2500.00
10/10/2024  GROCERY STORE  -127.43"
                value={transactionText}
                onIonInput={(e) => setTransactionText(e.detail.value || '')}
                rows={10}
              />
            </div>

            {/* Show error inline */}
            {error && step === 'input' && (
              <div className="error-feedback">
                <IonText color="warning">
                  <p>{error}</p>
                </IonText>
              </div>
            )}

            <div className="action-buttons">
              <IonButton fill="outline" onClick={onSkip}>
                <IonIcon icon={arrowBack} slot="start" />
                Back
              </IonButton>
              <IonButton
                onClick={handleGeneratePrompt}
                disabled={!transactionText.trim()}
              >
                Generate AI Prompt
              </IonButton>
            </div>
          </IonCardContent>
        </IonCard>
      )}

      {step === 'prompt' && (
        <IonCard>
          <IonCardHeader>
            <IonCardTitle>Copy AI Prompt</IonCardTitle>
          </IonCardHeader>
          <IonCardContent>
            <IonText>
              <p>
                Copy the prompt below and paste it into your AI assistant
                (ChatGPT, etc.):
              </p>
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
              <IonButton
                fill="outline"
                onClick={() => {
                  setStep('input');
                  setCopied(false);
                }}
              >
                <IonIcon icon={arrowBack} slot="start" />
                Back
              </IonButton>
              <IonButton
                onClick={handleCopyPrompt}
                color={copied ? 'success' : 'primary'}
              >
                <IonIcon icon={copied ? checkmarkCircle : copy} slot="start" />
                {copied ? 'Copied!' : 'Copy Prompt'}
              </IonButton>
            </div>
          </IonCardContent>
        </IonCard>
      )}

      {step === 'paste' && (
        <IonCard>
          <IonCardHeader>
            <IonCardTitle>Paste AI Response</IonCardTitle>
          </IonCardHeader>
          <IonCardContent>
            <IonText>
              <p>Paste the complete budget JSON object from your AI assistant below:</p>
            </IonText>

            <IonTextarea
              shape="round"
              className="transaction-textarea"
              placeholder='Paste the AI response here (should be a complete budget JSON object that validates against the backup restore schema)'
              value={aiResponse}
              onIonInput={(e) => setAiResponse(e.detail.value || '')}
              rows={10}
            />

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
                  <p><strong>How to fix this:</strong></p>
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
                  onClick={handleCopyErrors}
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

            <div className="action-buttons">
              <IonButton
                onClick={handleProcessResponse}
                disabled={!aiResponse.trim()}
              >
                Process AI Response
              </IonButton>

              <IonButton
                fill="clear"
                onClick={() => {
                  setStep('input');
                  setAiResponse('');
                  setError('');
                  setValidationErrors([]);
                }}
              >
                Start Over
              </IonButton>
            </div>
          </IonCardContent>
        </IonCard>
      )}

    </div>
  );
};
