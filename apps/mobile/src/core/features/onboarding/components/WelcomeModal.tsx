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
  rocketOutline,
  sparklesOutline,
  checkmarkCircle,
} from 'ionicons/icons';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import FeaturesList from '@/core/components/FeaturesList';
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
import { OnboardingAnalytics } from '@/services/onboarding-analytics.service';
import { useApiRequest } from '@/core/hooks/useApiRequest';
import './WelcomeModal.scss';

interface WelcomeModalProps {
  isOpen: boolean;
  onClose: () => void;
  onBudgetCreated?: (budgetId: string) => void;
  onStartFromScratch?: () => void;
}

type WelcomeStep =
  | 'intro'
  | 'features'
  | 'choice'
  | 'themeSelection'
  | 'creating';

/** Maximum items to show before "Browse all..." */
const MAX_VISIBLE_ITEMS = 6;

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
    OnboardingAnalytics.trackOnboardingStep('welcome_completed', {
      completedStep: currentStep,
      createdSampleBudget: !!createdBudgetId,
    });
    onClose();
  }, [currentStep, createdBudgetId, onClose]);

  const handleCreateSampleBudget = useCallback(
    async (
      themeIdOverride?: string | null,
      iconSetIdOverride?: string | null,
    ) => {
      setIsCreating(true);
      setError(null);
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
              setCreatedBudgetId(result.budgetId);
              OnboardingAnalytics.trackOnboardingStep('budget_created', {
                method: 'sample',
                accountCount: result.accountCount,
                categoryCount: result.categoryCount,
                itemCount: result.itemCount,
                themeId: themeToUse,
                iconSetId: iconSetToUse,
              });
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
            // Go back to theme selection if available, otherwise choice
            setCurrentStep(
              themes.length > 0 || iconSets.length > 0
                ? 'themeSelection'
                : 'choice',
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
    OnboardingAnalytics.trackOnboardingStep('welcome_completed', {
      completedStep: 'choice',
      createdSampleBudget: false,
      choseFromScratch: true,
    });
    onClose();
    onStartFromScratch?.();
  }, [onClose, onStartFromScratch]);

  // Handle back navigation based on current step
  const handleBack = useCallback(() => {
    switch (currentStep) {
      case 'features':
        setCurrentStep('intro');
        break;
      case 'choice':
        setCurrentStep('features');
        break;
      case 'themeSelection':
        setCurrentStep('choice');
        break;
      default:
        break;
    }
  }, [currentStep]);

  // Show back button for all steps except intro and creating
  const showBackButton = currentStep !== 'intro' && currentStep !== 'creating';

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
        Setting up accounts, categories, and sample transactions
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
