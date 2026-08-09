/**
 * Welcome Modal Component
 *
 * Shown to first-time users after signup to introduce the app, and to
 * returning users with zero budgets (who land directly on the choice step).
 * The choice step asks the intent question first (receipt plan 2026-08-06,
 * D4): start with a budget (sample budget or the Create Budget dialog) or
 * start by capturing receipts (creates a receipts-first budget and lands on
 * the Receipts tab).
 */

import React, { useState, useCallback, useEffect } from 'react';
import {
  IonButton,
  IonIcon,
  IonInput,
  IonItem,
  IonList,
  IonSpinner,
  IonText,
} from '@ionic/react';
import {
  receiptOutline,
  rocketOutline,
  sparklesOutline,
  walletOutline,
  checkmarkCircle,
} from 'ionicons/icons';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import FeaturesList from '@/core/components/FeaturesList';
import FieldLabel from '@/core/components/FieldLabel';
import FormError from '@/core/components/FormError';
import { ThemePickerModal } from '@/features/theming/components/ThemePickerModal';
import { IconSetPickerModal } from '@/features/theming/components/IconSetPickerModal';
import {
  createSampleBudget,
  completeWelcome,
  getOnboardingThemes,
  getOnboardingIconSets,
  OnboardingTheme,
  OnboardingIconSet,
} from '@/api/onboarding.api';
import { useApiRequest } from '@/core/hooks/useApiRequest';
import { useApp } from '@/core/features/app/contexts/AppContext';
import {
  DEFAULT_RECEIPTS_FIRST_BUDGET_NAME,
  RECEIPT_QUOTA_FREE_LIFETIME,
} from '@my-eb-app/shared';
import { subscriptionService } from '@/core/features/subscription/services/SubscriptionService';
import type { Budget } from '@my-eb-app/shared/types/budget-tracker';
import './WelcomeModal.scss';

interface WelcomeModalProps {
  isOpen: boolean;
  onClose: () => void;
  onBudgetCreated?: (budgetId: string) => void;
  onStartFromScratch?: () => void;
  /**
   * A receipts-first budget was created from the capture-receipts fork (D4).
   * The parent lands the user on the new budget's Receipts tab. Awaited
   * before the modal closes so the budget is fully selected first (same SSE
   * race guard as onBudgetCreated).
   */
  onReceiptsBudgetCreated?: (budgetId: string) => void | Promise<void>;
  /**
   * Step shown when the modal opens: 'intro' for first-time users (default),
   * 'choice' for returning users with zero budgets, who go straight to the
   * intent fork (D4).
   */
  initialStep?: 'intro' | 'choice';
}

type WelcomeStep =
  | 'intro'
  | 'features'
  | 'choice'
  | 'budgetChoice'
  | 'receiptsName'
  | 'themeSelection'
  | 'creating';

/** Maximum items to show before "Browse all..." */
const MAX_VISIBLE_ITEMS = 6;

const WelcomeModal: React.FC<WelcomeModalProps> = ({
  isOpen,
  onClose,
  onBudgetCreated,
  onStartFromScratch,
  onReceiptsBudgetCreated,
  initialStep = 'intro',
}) => {
  const [currentStep, setCurrentStep] = useState<WelcomeStep>(initialStep);
  const [isCreating, setIsCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Which flow is in the 'creating' step (drives its copy)
  const [creatingFlow, setCreatingFlow] = useState<'sample' | 'receipts'>(
    'sample',
  );

  // Receipts-first container name (D1: defaults to "My Budget")
  const [receiptsBudgetName, setReceiptsBudgetName] = useState<string>(
    DEFAULT_RECEIPTS_FIRST_BUDGET_NAME,
  );
  const trimmedReceiptsBudgetName = receiptsBudgetName.trim();

  const { budgetTrackerService } = useApp();

  // Reset to the entry step whenever the modal (re)opens
  useEffect(() => {
    if (isOpen) {
      setCurrentStep(initialStep);
      setReceiptsBudgetName(DEFAULT_RECEIPTS_FIRST_BUDGET_NAME);
      setError(null);
    }
  }, [isOpen, initialStep]);

  // Theme selection state
  const [themes, setThemes] = useState<OnboardingTheme[]>([]);
  const [selectedThemeId, setSelectedThemeId] = useState<string | null>(null);
  const [selectedThemeName, setSelectedThemeName] = useState<string | null>(
    null,
  );
  const [showThemePicker, setShowThemePicker] = useState(false);

  // Icon set selection state
  const [iconSets, setIconSets] = useState<OnboardingIconSet[]>([]);
  const [selectedIconSetId, setSelectedIconSetId] = useState<string | null>(
    null,
  );
  const [selectedIconSetName, setSelectedIconSetName] = useState<string | null>(
    null,
  );
  const [showIconSetPicker, setShowIconSetPicker] = useState(false);

  const [loading, setLoading] = useState(false);

  const { request } = useApiRequest();

  const handleClose = useCallback(async () => {
    // Mark welcome as completed even if they skip
    await completeWelcome();
    onClose();
  }, [onClose]);

  const handleCreateSampleBudget = useCallback(
    async (
      themeIdOverride?: string | null,
      iconSetIdOverride?: string | null,
    ) => {
      setIsCreating(true);
      setError(null);
      setCreatingFlow('sample');
      setCurrentStep('creating');

      // Use overrides if provided (for fallback cases), otherwise use selected values
      const themeToUse =
        themeIdOverride !== undefined ? themeIdOverride : selectedThemeId;
      const iconSetToUse =
        iconSetIdOverride !== undefined ? iconSetIdOverride : selectedIconSetId;

      await request(
        (opts) =>
          createSampleBudget(
            themeToUse || undefined,
            iconSetToUse || undefined,
            opts,
          ),
        {
          context: 'create sample budget',
          awaitSSEConfirmation: true,
          // Don't show default success toast - we handle navigation instead
          successMessage: undefined,
          onSuccess: async (result) => {
            if (result.success && result.budgetId) {
              // Complete welcome and navigate immediately
              // CRITICAL: Must await onBudgetCreated to ensure budget is fully selected
              // (budgets list loaded, EntityStateStore._budgetId set) before closing modal.
              // Without await, a race condition causes SSE events to be filtered out
              // because _budgetId doesn't match, breaking resolve and other operations.
              await completeWelcome();
              await onBudgetCreated?.(result.budgetId);
              onClose();
            } else {
              // API returned failure in result
              throw new Error(result.error || 'Failed to create sample budget');
            }
          },
          onError: (err) => {
            setError(
              err instanceof Error ? err.message : 'Something went wrong',
            );
            // Go back to theme selection if available, otherwise the budget
            // options step
            setCurrentStep(
              themes.length > 0 || iconSets.length > 0
                ? 'themeSelection'
                : 'budgetChoice',
            );
          },
          onSettled: () => setIsCreating(false),
        },
      );
    },
    [
      request,
      onBudgetCreated,
      onClose,
      selectedThemeId,
      selectedIconSetId,
      themes.length,
      iconSets.length,
    ],
  );

  // Load themes and icon sets when user chooses "Sample Budget"
  const handleChooseSampleBudget = useCallback(async () => {
    setLoading(true);
    setError(null);

    try {
      // Fetch themes and icon sets in parallel
      const [themesResult, iconSetsResult] = await Promise.all([
        getOnboardingThemes(),
        getOnboardingIconSets(),
      ]);

      const hasThemes = themesResult && themesResult.themes.length > 0;
      const hasIconSets = iconSetsResult && iconSetsResult.iconSets.length > 0;

      if (hasThemes || hasIconSets) {
        if (hasThemes) {
          setThemes(themesResult.themes);
          setSelectedThemeId(themesResult.defaultThemeId);
          const defaultTheme = themesResult.themes.find(
            (t) => t.id === themesResult.defaultThemeId,
          );
          setSelectedThemeName(defaultTheme?.nm || null);
        }
        if (hasIconSets) {
          setIconSets(iconSetsResult.iconSets);
          setSelectedIconSetId(iconSetsResult.defaultIconSetId);
          const defaultIconSet = iconSetsResult.iconSets.find(
            (s) => s.id === iconSetsResult.defaultIconSetId,
          );
          setSelectedIconSetName(defaultIconSet?.nm || null);
        }
        setCurrentStep('themeSelection');
      } else {
        // No themes or icon sets available - proceed directly with defaults
        console.warn(
          '[WelcomeModal] No themes or icon sets available, creating budget with defaults',
        );
        handleCreateSampleBudget(null, null);
      }
    } catch (err) {
      // Fetch failed - proceed directly with defaults
      console.error('[WelcomeModal] Failed to fetch themes/icon sets:', err);
      handleCreateSampleBudget(null, null);
    } finally {
      setLoading(false);
    }
  }, [handleCreateSampleBudget]);

  const handleStartFromScratch = useCallback(async () => {
    await completeWelcome();
    onClose();
    onStartFromScratch?.();
  }, [onClose, onStartFromScratch]);

  // Create the receipts-first budget container (D1/D4): a real budget with
  // zero accounts/categories/flows, marked receiptsFirst at creation. The
  // parent then lands the user on its Receipts tab.
  const handleCreateReceiptsBudget = useCallback(async () => {
    if (!trimmedReceiptsBudgetName) {
      return;
    }
    setIsCreating(true);
    setError(null);
    setCreatingFlow('receipts');
    setCurrentStep('creating');

    await request(
      (opts) => {
        const container: Budget = {
          id: '',
          nm: trimmedReceiptsBudgetName,
          cur: 'USD',
          upd: new Date().toISOString(),
          receiptsFirst: true,
        };
        // select=true so the tab bar knows the mode before landing on Receipts
        return budgetTrackerService.saveBudget(container, true, opts);
      },
      {
        context: 'create receipts-first budget',
        awaitSSEConfirmation: true,
        optimistic: true,
        // No success toast: we navigate to the Receipts tab instead
        successMessage: undefined,
        onSuccess: async (created) => {
          if (created?.id) {
            // Same ordering as the sample path: complete welcome and let the
            // parent select/navigate BEFORE closing, so SSE events for the
            // new budget are not filtered out by a stale budget id.
            await completeWelcome();
            await onReceiptsBudgetCreated?.(created.id);
            onClose();
          } else {
            setError('Something went wrong. Please try again.');
            setCurrentStep('receiptsName');
          }
        },
        onError: (err) => {
          setError(err.message || 'Something went wrong. Please try again.');
          setCurrentStep('receiptsName');
        },
        onSettled: () => setIsCreating(false),
      },
    );
  }, [
    request,
    budgetTrackerService,
    trimmedReceiptsBudgetName,
    onReceiptsBudgetCreated,
    onClose,
  ]);

  // Handle back navigation based on current step
  const handleBack = useCallback(() => {
    switch (currentStep) {
      case 'features':
        setCurrentStep('intro');
        break;
      case 'choice':
        setCurrentStep('features');
        break;
      case 'budgetChoice':
      case 'receiptsName':
        setCurrentStep('choice');
        break;
      case 'themeSelection':
        setCurrentStep('budgetChoice');
        break;
      default:
        break;
    }
  }, [currentStep]);

  // Show back button on every step after the entry step ('intro' for new
  // users, 'choice' for returning users) except while creating
  const showBackButton =
    currentStep !== initialStep && currentStep !== 'creating';

  // Handle theme selection from quick picks
  const handleSelectTheme = useCallback((theme: OnboardingTheme) => {
    setSelectedThemeId(theme.id);
    setSelectedThemeName(theme.nm);
  }, []);

  // Handle icon set selection from quick picks
  const handleSelectIconSet = useCallback((iconSet: OnboardingIconSet) => {
    setSelectedIconSetId(iconSet.id);
    setSelectedIconSetName(iconSet.nm);
  }, []);

  // Handle theme selection from picker modal
  const handleThemePickerSelect = useCallback(
    (themeId: string | null, themeName: string | null) => {
      setSelectedThemeId(themeId);
      setSelectedThemeName(themeName);
    },
    [],
  );

  // Handle icon set selection from picker modal
  const handleIconSetPickerSelect = useCallback(
    (iconSetId: string | null, iconSetName: string | null) => {
      setSelectedIconSetId(iconSetId);
      setSelectedIconSetName(iconSetName);
    },
    [],
  );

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
        See exactly how much you'll have next week, next month, or next payday.
        No more surprises, no more overdrafts.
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

      <FeaturesList />

      <div className="welcome-modal__actions">
        <IonButton
          expand="block"
          onClick={() => setCurrentStep('choice')}
          className="welcome-modal__primary-btn"
        >
          Continue
        </IonButton>
      </div>
    </div>
  );

  // The D4 intent fork: budget-first or receipts-first
  const renderChoiceStep = () => (
    <div className="welcome-modal__content">
      <h2 className="welcome-modal__section-title">
        How would you like to start?
      </h2>

      <div className="welcome-modal__choice-cards">
        <button
          className="welcome-modal__choice-card"
          onClick={() => setCurrentStep('budgetChoice')}
        >
          <IonIcon
            icon={walletOutline}
            className="welcome-modal__choice-icon"
          />
          <h3>Start with a budget</h3>
          <p>
            Set up your budget now: use a sample, build it yourself, or let AI
            help.
          </p>
        </button>

        <button
          className="welcome-modal__choice-card"
          onClick={() => setCurrentStep('receiptsName')}
        >
          <IonIcon
            icon={receiptOutline}
            className="welcome-modal__choice-icon"
          />
          <h3>Start by capturing receipts</h3>
          <p>
            Scan receipts as you go, then build your budget from them whenever
            you are ready.
          </p>
          {!subscriptionService.isPremium() && (
            // Plan honesty up front (D12): the free scan allowance paces this
            // path and building from receipts is Premium (v2 pricing D5);
            // discovering either mid-workflow reads as a roadblock.
            <span
              className="welcome-modal__choice-plan"
              data-testid="receipts-plan-caption"
            >
              Free plan: {RECEIPT_QUOTA_FREE_LIFETIME} receipt scans included.
              Building the budget from them is a Premium feature.
            </span>
          )}
        </button>
      </div>
    </div>
  );

  // The budget-first options (unchanged from before the intent fork)
  const renderBudgetChoiceStep = () => (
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
          onClick={handleChooseSampleBudget}
          disabled={loading}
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
          disabled={loading}
        >
          <IonIcon
            icon={sparklesOutline}
            className="welcome-modal__choice-icon"
          />
          <h3>Start from Scratch</h3>
          <p>Create your budget manually or with AI!</p>
        </button>
      </div>
    </div>
  );

  // The receipts-first fork: name the container, then land on Receipts (D4)
  const renderReceiptsNameStep = () => (
    <div className="welcome-modal__content">
      <h2 className="welcome-modal__section-title">Name your budget</h2>
      <p className="welcome-modal__description">
        Your receipts are collected in a budget. Give it a name, then start
        scanning. The sync button on the Receipts tab builds your budget from
        them whenever you want.
      </p>

      {error && (
        <div className="welcome-modal__error">
          <IonText color="danger">{error}</IonText>
        </div>
      )}

      <IonList inset={true} className="welcome-modal__name-list">
        <IonItem lines="none">
          <div className="welcome-modal__name-field">
            <FieldLabel
              label="Name"
              required
              stacked
              info="The name of the budget your receipts are collected in. You can rename it anytime from the Budgets page."
            />
            <IonInput
              className="no-underline"
              value={receiptsBudgetName}
              onIonInput={(e) =>
                setReceiptsBudgetName(e.detail.value?.slice(0, 50) ?? '')
              }
              maxlength={50}
              placeholder={DEFAULT_RECEIPTS_FIRST_BUDGET_NAME}
              required
              disabled={isCreating}
              autocorrect="off"
              aria-label="Budget name"
            />
            <FormError message="Required" show={!trimmedReceiptsBudgetName} />
          </div>
        </IonItem>
      </IonList>

      <div className="welcome-modal__actions">
        <IonButton
          expand="block"
          onClick={handleCreateReceiptsBudget}
          disabled={!trimmedReceiptsBudgetName || isCreating}
          className="welcome-modal__primary-btn"
        >
          Start Capturing Receipts
        </IonButton>
      </div>
    </div>
  );

  const renderThemeSelectionStep = () => {
    const visibleThemes = themes.slice(0, MAX_VISIBLE_ITEMS);
    const hasMoreThemes = themes.length > MAX_VISIBLE_ITEMS;
    const visibleIconSets = iconSets.slice(0, MAX_VISIBLE_ITEMS);
    const hasMoreIconSets = iconSets.length > MAX_VISIBLE_ITEMS;

    return (
      <div className="welcome-modal__content welcome-modal__content--selection">
        <h2 className="welcome-modal__section-title">Customize Your Budget</h2>
        <p className="welcome-modal__description">
          Choose a theme and icon set. You can change these anytime.
        </p>

        {error && (
          <div className="welcome-modal__error">
            <IonText color="danger">{error}</IonText>
          </div>
        )}

        {/* Theme Selection */}
        {themes.length > 0 && (
          <div className="welcome-modal__selection-section">
            <h3 className="welcome-modal__selection-label">Theme</h3>
            <div className="welcome-modal__theme-cards">
              {visibleThemes.map((theme) => (
                <button
                  key={theme.id}
                  className={`welcome-modal__theme-card ${
                    selectedThemeId === theme.id
                      ? 'welcome-modal__theme-card--selected'
                      : ''
                  }`}
                  onClick={() => handleSelectTheme(theme)}
                >
                  <span className="welcome-modal__theme-name">{theme.nm}</span>
                  {selectedThemeId === theme.id && (
                    <IonIcon
                      icon={checkmarkCircle}
                      className="welcome-modal__theme-check"
                    />
                  )}
                </button>
              ))}
            </div>
            {(hasMoreThemes || selectedThemeName) && (
              <button
                className="welcome-modal__browse-link"
                onClick={() => setShowThemePicker(true)}
              >
                {selectedThemeName &&
                !visibleThemes.some((t) => t.id === selectedThemeId)
                  ? `Selected: ${selectedThemeName} · Browse all...`
                  : 'Browse all themes...'}
              </button>
            )}
          </div>
        )}

        {/* Icon Set Selection */}
        {iconSets.length > 0 && (
          <div className="welcome-modal__selection-section">
            <h3 className="welcome-modal__selection-label">Icons</h3>
            <div className="welcome-modal__theme-cards">
              {visibleIconSets.map((iconSet) => (
                <button
                  key={iconSet.id}
                  className={`welcome-modal__theme-card ${
                    selectedIconSetId === iconSet.id
                      ? 'welcome-modal__theme-card--selected'
                      : ''
                  }`}
                  onClick={() => handleSelectIconSet(iconSet)}
                >
                  <span className="welcome-modal__theme-name">
                    {iconSet.nm}
                  </span>
                  {selectedIconSetId === iconSet.id && (
                    <IonIcon
                      icon={checkmarkCircle}
                      className="welcome-modal__theme-check"
                    />
                  )}
                </button>
              ))}
            </div>
            {(hasMoreIconSets || selectedIconSetName) && (
              <button
                className="welcome-modal__browse-link"
                onClick={() => setShowIconSetPicker(true)}
              >
                {selectedIconSetName &&
                !visibleIconSets.some((s) => s.id === selectedIconSetId)
                  ? `Selected: ${selectedIconSetName} · Browse all...`
                  : 'Browse all icon sets...'}
              </button>
            )}
          </div>
        )}

        <div className="welcome-modal__actions">
          <IonButton
            expand="block"
            onClick={() => handleCreateSampleBudget()}
            className="welcome-modal__primary-btn"
          >
            Create Budget
          </IonButton>
        </div>
      </div>
    );
  };

  const renderCreatingStep = () => (
    <div className="welcome-modal__content welcome-modal__content--centered">
      <IonSpinner name="crescent" className="welcome-modal__spinner" />
      <h2 className="welcome-modal__section-title">Creating your budget...</h2>
      <p className="welcome-modal__description">
        {creatingFlow === 'receipts'
          ? 'Getting the Receipts tab ready for your first scan'
          : 'Setting up accounts, categories, and sample transactions'}
      </p>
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
      case 'budgetChoice':
        return renderBudgetChoiceStep();
      case 'receiptsName':
        return renderReceiptsNameStep();
      case 'themeSelection':
        return renderThemeSelectionStep();
      case 'creating':
        return renderCreatingStep();
      default:
        return renderIntroStep();
    }
  };

  return (
    <>
      <StandardModalLayout
        isOpen={isOpen}
        onClose={handleClose}
        onBack={showBackButton ? handleBack : undefined}
        title="Welcome"
        className="welcome-modal"
        hideSave
        canDismiss={!isCreating}
        useReadableFonts
      >
        {renderStep()}
      </StandardModalLayout>

      {/* Theme Picker Modal */}
      <ThemePickerModal
        isOpen={showThemePicker}
        selectedId={selectedThemeId}
        onSelect={handleThemePickerSelect}
        onClose={() => setShowThemePicker(false)}
        initialSegment="community"
      />

      {/* Icon Set Picker Modal */}
      <IconSetPickerModal
        isOpen={showIconSetPicker}
        selectedId={selectedIconSetId}
        onSelect={handleIconSetPickerSelect}
        onClose={() => setShowIconSetPicker(false)}
        initialSegment="community"
      />
    </>
  );
};

export default WelcomeModal;
