import React, { useState, useEffect } from 'react';
import {
  IonContent,
  IonPage,
  IonHeader,
  IonToolbar,
  IonTitle,
  IonButtons,
  IonButton,
  IonProgressBar,
} from '@ionic/react';
import { useHistory } from 'react-router-dom';
import WelcomeStep from '../components/WelcomeStep';
import PromptGenerator from '../components/PromptGenerator';
import JsonDropZone from '../components/JsonDropZone';
import ImportStep from '../components/ImportStep';
import type { UserContext } from '../services/PromptService';
import type { AIResponse } from '../services/AIResponseValidator';
import BudgetMethodSelector, { BudgetCreationMethod } from '../../budgets-mgmt/components/BudgetMethodSelector';
import '../../budgets-mgmt/components/BudgetMethodSelector.scss';
import { ROUTES } from '@/core/features/app/Routes';
import { useApp } from '@/core/features/app/contexts/AppContext';
import type { User } from '@/features/budget-tracker/types';

type OnboardingStep = 'welcome' | 'method-selection' | 'context' | 'paste' | 'import' | 'complete';

const CopyPromptOnboarding: React.FC = () => {
  const history = useHistory();
  const { budgetTrackerService } = useApp();
  const [currentStep, setCurrentStep] = useState<OnboardingStep>('welcome');
  const [userContext, setUserContext] = useState<UserContext>({});
  const [generatedPrompt, setGeneratedPrompt] = useState<string>('');
  const [aiResponse, setAiResponse] = useState<AIResponse | null>(null);
  const [user, setUser] = useState<User | null>(null);
  
  useEffect(() => {
    const subscription = budgetTrackerService.user$.subscribe(setUser);
    return () => subscription.unsubscribe();
  }, [budgetTrackerService]);
  
  const isPremium = user?.subscription?.status === 'premium';

  const handleSkip = () => {
    localStorage.setItem('skipAIOnboarding', 'true');
    history.push('/tracker/budgets');
  };

  const handleWelcomeComplete = () => {
    // If premium user, redirect to integrated AI
    if (isPremium) {
      history.push(`${ROUTES.BUDGET_TRACKER_CREATE_WITH_AI}?method=easiest`);
    } else {
      setCurrentStep('method-selection');
    }
  };

  const handleMethodSelected = (method: BudgetCreationMethod) => {
    if (method === 'premium-upgrade') {
      history.push(ROUTES.USER_SUBSCRIPTION);
      return;
    }

    switch (method) {
      case 'easy':
        localStorage.setItem('budgetMethodChosen', 'true');
        history.push(ROUTES.BUDGET_TRACKER_BUDGETS);
        break;
      case 'easier':
        setCurrentStep('context');
        break;
      case 'easiest':
        localStorage.setItem('budgetMethodChosen', 'true');
        history.push(`${ROUTES.BUDGET_TRACKER_CREATE_WITH_AI}?method=easiest`);
        break;
    }
  };

  const handleContextComplete = (context: UserContext, prompt: string) => {
    setUserContext(context);
    setGeneratedPrompt(prompt);
    setCurrentStep('paste');
  };

  const handleJsonPaste = (response: AIResponse) => {
    setAiResponse(response);
    setCurrentStep('import');
  };

  const handleImportComplete = () => {
    setCurrentStep('complete');
    // Navigate to budgets page after a short delay
    setTimeout(() => {
      history.push('/tracker/budgets');
    }, 1500);
  };

  const handleBack = () => {
    switch (currentStep) {
      case 'method-selection':
        setCurrentStep('welcome');
        break;
      case 'context':
        setCurrentStep('method-selection');
        break;
      case 'paste':
        setCurrentStep('context');
        break;
      case 'import':
        setCurrentStep('paste');
        break;
      default:
        break;
    }
  };

  const getProgress = () => {
    const steps: OnboardingStep[] = ['welcome', 'method-selection', 'context', 'paste', 'import', 'complete'];
    const currentIndex = steps.indexOf(currentStep);
    return (currentIndex + 1) / steps.length;
  };

  return (
    <IonPage>
      <IonHeader>
        <IonToolbar>
          <IonTitle>AI Budget Setup</IonTitle>
          <IonButtons slot="end">
            {currentStep !== 'complete' && (
              <IonButton onClick={handleSkip}>Skip</IonButton>
            )}
          </IonButtons>
        </IonToolbar>
        <IonProgressBar value={getProgress()} />
      </IonHeader>
      <IonContent className="copy-prompt-onboarding">
        {currentStep === 'welcome' && (
          <WelcomeStep onContinue={handleWelcomeComplete} onSkip={handleSkip} />
        )}

        {currentStep === 'method-selection' && (
          <div className="method-selection-step">
            <div className="step-header ion-padding">
              <h2>Choose Your Budget Creation Method</h2>
              <p>Pick the approach that works best for you:</p>
            </div>
            <BudgetMethodSelector
              onMethodSelected={handleMethodSelected}
              showTimeEstimates={true}
            />
            <div className="ion-padding">
              <IonButton fill="clear" onClick={() => setCurrentStep('welcome')}>
                Back
              </IonButton>
            </div>
          </div>
        )}

        {currentStep === 'context' && (
          <PromptGenerator
            onComplete={handleContextComplete}
            onBack={handleBack}
          />
        )}

        {currentStep === 'paste' && (
          <JsonDropZone
            prompt={generatedPrompt}
            onComplete={handleJsonPaste}
            onBack={handleBack}
          />
        )}

        {currentStep === 'import' && aiResponse && (
          <ImportStep
            data={aiResponse}
            onComplete={handleImportComplete}
            onBack={handleBack}
          />
        )}

        {currentStep === 'complete' && (
          <div className="completion-message">
            <h2>✅ Budget Created Successfully!</h2>
            <p>Redirecting to your budgets...</p>
          </div>
        )}
      </IonContent>
    </IonPage>
  );
};

export default CopyPromptOnboarding;