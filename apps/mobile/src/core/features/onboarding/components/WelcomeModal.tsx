/**
 * Welcome Modal Component
 *
 * Shown to first-time users after signup to introduce the app and offer
 * to create a sample budget. This dramatically improves onboarding by
 * giving users immediate value without requiring them to start from scratch.
 */

import React, { useState, useCallback } from 'react';
import { IonButton, IonIcon, IonText, IonSpinner } from '@ionic/react';
import {
  checkmarkCircleOutline,
  walletOutline,
  calendarOutline,
  sparklesOutline,
  rocketOutline,
} from 'ionicons/icons';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { createSampleBudget, completeWelcome } from '@/api/onboarding.api';
import { OnboardingAnalytics } from '@/services/onboarding-analytics.service';
import './WelcomeModal.scss';

interface WelcomeModalProps {
  isOpen: boolean;
  onClose: () => void;
  onBudgetCreated?: (budgetId: string) => void;
  onStartFromScratch?: () => void;
}

type WelcomeStep = 'intro' | 'features' | 'choice' | 'creating' | 'success';

const WelcomeModal: React.FC<WelcomeModalProps> = ({
  isOpen,
  onClose,
  onBudgetCreated,
  onStartFromScratch,
}) => {
  const [currentStep, setCurrentStep] = useState<WelcomeStep>('intro');
  const [isCreating, setIsCreating] = useState(false);
  const [createdBudgetId, setCreatedBudgetId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleClose = useCallback(async () => {
    // Mark welcome as completed even if they skip
    await completeWelcome();
    OnboardingAnalytics.trackOnboardingStep('welcome_completed', {
      completedStep: currentStep,
      createdSampleBudget: !!createdBudgetId,
    });
    onClose();
  }, [currentStep, createdBudgetId, onClose]);

  const handleCreateSampleBudget = useCallback(async () => {
    setIsCreating(true);
    setError(null);
    setCurrentStep('creating');

    try {
      const result = await createSampleBudget();

      if (result.success && result.budgetId) {
        setCreatedBudgetId(result.budgetId);
        setCurrentStep('success');
        OnboardingAnalytics.trackOnboardingStep('budget_created', {
          method: 'sample',
          accountCount: result.accountCount,
          categoryCount: result.categoryCount,
          itemCount: result.itemCount,
        });
      } else {
        setError(result.error || 'Failed to create sample budget');
        setCurrentStep('choice');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
      setCurrentStep('choice');
    } finally {
      setIsCreating(false);
    }
  }, []);

  const handleStartFromScratch = useCallback(async () => {
    await completeWelcome();
    OnboardingAnalytics.trackOnboardingStep('welcome_completed', {
      completedStep: 'choice',
      createdSampleBudget: false,
      choseFromScratch: true,
    });
    onClose();
    onStartFromScratch?.();
  }, [onClose, onStartFromScratch]);

  const handleViewBudget = useCallback(async () => {
    await completeWelcome();
    if (createdBudgetId && onBudgetCreated) {
      onBudgetCreated(createdBudgetId);
    }
    onClose();
  }, [createdBudgetId, onBudgetCreated, onClose]);

  const renderIntroStep = () => (
    <div className="welcome-modal__content">
      <div className="welcome-modal__hero">
        <img
          src="/logo.png"
          alt="Essential Budget"
          className="welcome-modal__logo"
        />
        <h1 className="welcome-modal__title">Welcome to Essential Budget!</h1>
        <p className="welcome-modal__subtitle">
          Your personal finance command center
        </p>
      </div>

      <p className="welcome-modal__description">
        Plan your finances, track your spending, and see your future balances
        before bills are due.
      </p>

      <div className="welcome-modal__actions">
        <IonButton
          expand="block"
          onClick={() => setCurrentStep('features')}
          className="welcome-modal__primary-btn"
        >
          Get Started
        </IonButton>
      </div>
    </div>
  );

  const renderFeaturesStep = () => (
    <div className="welcome-modal__content">
      <h2 className="welcome-modal__section-title">How it works</h2>

      <div className="welcome-modal__features">
        <div className="welcome-modal__feature">
          <IonIcon
            icon={walletOutline}
            className="welcome-modal__feature-icon"
          />
          <div className="welcome-modal__feature-text">
            <strong>Track Your Accounts</strong>
            <p>Add all of your bank accounts to see your complete picture</p>
          </div>
        </div>

        <div className="welcome-modal__feature">
          <IonIcon
            icon={calendarOutline}
            className="welcome-modal__feature-icon"
          />
          <div className="welcome-modal__feature-text">
            <strong>Schedule Income &amp; Expenses</strong>
            <p>
              Enter one-time or recurring income and expenses to forecast your
              cash flow
            </p>
          </div>
        </div>

        <div className="welcome-modal__feature">
          <IonIcon
            icon={checkmarkCircleOutline}
            className="welcome-modal__feature-icon"
          />
          <div className="welcome-modal__feature-text">
            <strong>Never Overdraft Again</strong>
            <p>
              See your future bank balances and know if you can afford purchases
            </p>
          </div>
        </div>
      </div>

      <div className="welcome-modal__actions">
        <IonButton
          expand="block"
          onClick={() => setCurrentStep('choice')}
          className="welcome-modal__primary-btn"
        >
          Continue
        </IonButton>
        <IonButton
          expand="block"
          fill="clear"
          onClick={() => setCurrentStep('intro')}
          className="welcome-modal__back-btn"
        >
          Back
        </IonButton>
      </div>
    </div>
  );

  const renderChoiceStep = () => (
    <div className="welcome-modal__content">
      <h2 className="welcome-modal__section-title">
        How would you like to start?
      </h2>

      {error && (
        <div className="welcome-modal__error">
          <IonText color="danger">{error}</IonText>
        </div>
      )}

      <div className="welcome-modal__choice-cards">
        <button
          className="welcome-modal__choice-card welcome-modal__choice-card--recommended"
          onClick={handleCreateSampleBudget}
        >
          <div className="welcome-modal__choice-badge">Recommended</div>
          <IonIcon
            icon={rocketOutline}
            className="welcome-modal__choice-icon"
          />
          <h3>Start with Sample Budget</h3>
          <p>
            Perfect for exploring the app or modifying to fit your finances!
          </p>
        </button>

        <button
          className="welcome-modal__choice-card"
          onClick={handleStartFromScratch}
        >
          <IonIcon
            icon={sparklesOutline}
            className="welcome-modal__choice-icon"
          />
          <h3>Start from Scratch</h3>
          <p>Create your budget manually or with AI!</p>
        </button>
      </div>

      <div className="welcome-modal__actions">
        <IonButton
          expand="block"
          fill="clear"
          onClick={() => setCurrentStep('features')}
          className="welcome-modal__back-btn"
        >
          Back
        </IonButton>
      </div>
    </div>
  );

  const renderCreatingStep = () => (
    <div className="welcome-modal__content welcome-modal__content--centered">
      <IonSpinner name="crescent" className="welcome-modal__spinner" />
      <h2 className="welcome-modal__section-title">Creating your budget...</h2>
      <p className="welcome-modal__description">
        Setting up accounts, categories, and sample transactions
      </p>
    </div>
  );

  const renderSuccessStep = () => (
    <div className="welcome-modal__content welcome-modal__content--centered">
      <IonIcon
        icon={checkmarkCircleOutline}
        className="welcome-modal__success-icon"
      />
      <h2 className="welcome-modal__section-title">You're all set!</h2>
      <p className="welcome-modal__description">
        Your sample budget is ready with:
      </p>

      <ul className="welcome-modal__success-list">
        <li>3 accounts (Checking, Savings, Credit Card)</li>
        <li>Common expense categories organized by type</li>
        <li>Sample bills and income to show you how it works</li>
      </ul>

      <p className="welcome-modal__tip">
        <strong>Tip:</strong> Check out the Planner tab to see your projected
        cash flow!
      </p>

      <div className="welcome-modal__actions">
        <IonButton
          expand="block"
          onClick={handleViewBudget}
          className="welcome-modal__primary-btn"
        >
          View My Budget
        </IonButton>
      </div>
    </div>
  );

  const renderStep = () => {
    switch (currentStep) {
      case 'intro':
        return renderIntroStep();
      case 'features':
        return renderFeaturesStep();
      case 'choice':
        return renderChoiceStep();
      case 'creating':
        return renderCreatingStep();
      case 'success':
        return renderSuccessStep();
      default:
        return renderIntroStep();
    }
  };

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={handleClose}
      title="Welcome"
      className="welcome-modal"
      hideSave
      canDismiss={!isCreating}
    >
      {renderStep()}
    </StandardModalLayout>
  );
};

export default WelcomeModal;
