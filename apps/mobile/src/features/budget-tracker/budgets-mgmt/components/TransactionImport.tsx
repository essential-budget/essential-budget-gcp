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
  IonAlert,
} from '@ionic/react';
import { clipboard, copy, checkmarkCircle } from 'ionicons/icons';
import type { SuggestedBudgetItem } from '../../services/TransactionAnalysisService';
import { TransactionAnalysisService } from '../../services/TransactionAnalysisService';
import './TransactionImport.scss';

interface TransactionImportProps {
  onTransactionsAnalyzed: (suggestions: SuggestedBudgetItem[]) => void;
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
  const [showAlert, setShowAlert] = useState(false);

  const service = TransactionAnalysisService.getInstance();

  const handleGeneratePrompt = () => {
    if (!transactionText.trim()) {
      setError('Please paste your transactions first');
      setShowAlert(true);
      return;
    }

    const prompt = service.generateAnalysisPrompt(transactionText);
    setGeneratedPrompt(prompt);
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
      setShowAlert(true);
    }
  };

  const handleProcessResponse = () => {
    const suggestions = service.validateAIResponse(aiResponse);

    if (!suggestions) {
      setError(
        'Invalid AI response format. Please ensure the AI returned a valid JSON array.',
      );
      setShowAlert(true);
      return;
    }

    if (suggestions.length === 0) {
      setError('No budget items were found in the AI response.');
      setShowAlert(true);
      return;
    }

    onTransactionsAnalyzed(suggestions);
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
                  budget with AI assistance.
                </p>
              </IonText>
              <div className="source-list">
                <IonText>
                  <p>You can copy transactions from:</p>
                  <ul>
                    <li>Your online banking transaction history</li>
                    <li>Downloaded bank statements (CSV format)</li>
                    <li>Any text format with dates and amounts</li>
                  </ul>
                </IonText>
              </div>
            </div>

            <div className="right-column">
              <IonTextarea
                shape="round"
                className="transaction-textarea"
                placeholder="Paste your transactions here...

Example:
10/15/2024  NETFLIX.COM  -15.99
10/14/2024  PAYROLL DEPOSIT  +2500.00
10/10/2024  WALMART  -127.43"
                value={transactionText}
                onIonChange={(e) => setTransactionText(e.detail.value || '')}
                rows={10}
              />
            </div>

            <div className="action-buttons">
              <IonButton
                onClick={handleGeneratePrompt}
                disabled={!transactionText.trim()}
              >
                Generate AI Prompt
              </IonButton>
              <IonButton fill="clear" onClick={onSkip}>
                Skip Transaction Import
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

            <IonButton
              className="responsive-button"
              onClick={handleCopyPrompt}
              color={copied ? 'success' : 'primary'}
            >
              <IonIcon icon={copied ? checkmarkCircle : copy} slot="start" />
              {copied ? 'Copied!' : 'Copy Prompt'}
            </IonButton>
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
              <p>Paste the JSON response from your AI assistant below:</p>
            </IonText>

            <IonTextarea
              className="ai-response-textarea"
              placeholder='Paste the AI response here (should be a JSON array starting with "[" and ending with "]")'
              value={aiResponse}
              onIonChange={(e) => setAiResponse(e.detail.value || '')}
              rows={10}
            />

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
                }}
              >
                Start Over
              </IonButton>
            </div>
          </IonCardContent>
        </IonCard>
      )}

      <IonAlert
        isOpen={showAlert}
        onDidDismiss={() => setShowAlert(false)}
        header="Error"
        message={error}
        buttons={['OK']}
      />
    </div>
  );
};
