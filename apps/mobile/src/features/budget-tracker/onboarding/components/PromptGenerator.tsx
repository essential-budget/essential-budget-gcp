import React, { useState } from 'react';
import {
  IonCard,
  IonCardHeader,
  IonCardTitle,
  IonCardContent,
  IonButton,
  IonInput,
  IonTextarea,
  IonItem,
  IonLabel,
  IonSelect,
  IonSelectOption,
  IonToast,
  IonIcon,
} from '@ionic/react';
import { copy, checkmark } from 'ionicons/icons';
import { PromptService, UserContext } from '../services/PromptService';

interface PromptGeneratorProps {
  onComplete: (context: UserContext, prompt: string) => void;
  onBack: () => void;
}

const PromptGenerator: React.FC<PromptGeneratorProps> = ({
  onComplete,
  onBack,
}) => {
  const [context, setContext] = useState<UserContext>({
    currency: 'USD',
  });
  const [generatedPrompt, setGeneratedPrompt] = useState<string>('');
  const [showToast, setShowToast] = useState(false);
  const [copied, setCopied] = useState(false);

  const handleGeneratePrompt = () => {
    const prompt = PromptService.generatePrompt(context);
    const formattedPrompt = PromptService.formatPromptForCopy(prompt);
    setGeneratedPrompt(formattedPrompt);
  };

  const handleCopyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(generatedPrompt);
      setCopied(true);
      setShowToast(true);
      // Auto-continue after copying
      setTimeout(() => {
        onComplete(context, generatedPrompt);
      }, 1500);
    } catch (error) {
      console.error('Failed to copy prompt:', error);
    }
  };

  const handleInputChange = (field: keyof UserContext, value: string) => {
    setContext((prev) => ({
      ...prev,
      [field]: value,
    }));
    // Reset generated prompt when context changes
    setGeneratedPrompt('');
    setCopied(false);
  };

  return (
    <div className="prompt-generator">
      <IonCard>
        <IonCardHeader>
          <IonCardTitle>Tell Us About Your Finances</IonCardTitle>
        </IonCardHeader>
        <IonCardContent>
          <div className="context-form">
            <IonItem>
              <IonLabel position="stacked">Monthly Income (optional)</IonLabel>
              <IonInput
                type="text"
                placeholder="e.g., $5,000"
                value={context.income}
                onIonInput={(e) => handleInputChange('income', e.detail.value!)}
              />
            </IonItem>

            <IonItem>
              <IonLabel position="stacked">
                Typical Monthly Expenses (optional)
              </IonLabel>
              <IonTextarea
                placeholder="e.g., Rent $1,500, groceries $400, utilities $200..."
                value={context.expenses}
                onIonInput={(e) =>
                  handleInputChange('expenses', e.detail.value!)
                }
                rows={3}
              />
            </IonItem>

            <IonItem>
              <IonLabel position="stacked">Financial Goals (optional)</IonLabel>
              <IonTextarea
                placeholder="e.g., Save for emergency fund, pay off credit card debt, save for vacation..."
                value={context.goals}
                onIonInput={(e) => handleInputChange('goals', e.detail.value!)}
                rows={3}
              />
            </IonItem>

            <IonItem>
              <IonLabel position="stacked">Currency</IonLabel>
              <IonSelect
                value={context.currency}
                onIonChange={(e) =>
                  handleInputChange('currency', e.detail.value)
                }
              >
                <IonSelectOption value="USD">USD ($)</IonSelectOption>
                <IonSelectOption value="EUR">EUR (€)</IonSelectOption>
                <IonSelectOption value="GBP">GBP (£)</IonSelectOption>
                <IonSelectOption value="CAD">CAD ($)</IonSelectOption>
                <IonSelectOption value="AUD">AUD ($)</IonSelectOption>
                <IonSelectOption value="JPY">JPY (¥)</IonSelectOption>
              </IonSelect>
            </IonItem>
          </div>

          {!generatedPrompt && (
            <IonButton
              expand="block"
              onClick={handleGeneratePrompt}
              color="primary"
              className="generate-button"
            >
              Generate AI Prompt
            </IonButton>
          )}

          {generatedPrompt && (
            <div className="prompt-display">
              <h3>Your AI Prompt:</h3>
              <div className="prompt-box">
                <pre>{generatedPrompt}</pre>
              </div>
              <IonButton
                expand="block"
                onClick={handleCopyPrompt}
                color={copied ? 'success' : 'primary'}
                disabled={copied}
              >
                <IonIcon icon={copied ? checkmark : copy} slot="start" />
                {copied ? 'Copied! Continuing...' : 'Copy Prompt & Continue'}
              </IonButton>
              <div className="ai-recommendations">
                <p className="helper-text">
                  <strong>Recommended AI LLM Models:</strong>
                </p>
                <ul className="model-list">
                  <li>
                    <strong>Gemini 2.5 Pro</strong>
                  </li>
                  <li>
                    <strong>Claude Opus 4.1</strong>
                  </li>
                </ul>
                <p className="helper-text">
                  In our testing, these models performed the best at analyzing
                  bank transactions and converting them into accurate budgets.
                </p>
              </div>
            </div>
          )}

          <div className="button-group">
            <IonButton fill="clear" onClick={onBack}>
              Back
            </IonButton>
          </div>
        </IonCardContent>
      </IonCard>

      <IonToast
        isOpen={showToast}
        onDidDismiss={() => setShowToast(false)}
        message="Prompt copied to clipboard!"
        duration={2000}
        position="top"
        color="success"
      />
    </div>
  );
};

export default PromptGenerator;
