import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  IonButton,
  IonContent,
  IonIcon,
  IonSegment,
  IonSegmentButton,
  IonLabel,
  IonItem,
  IonInput,
  IonNote,
  IonSpinner,
  IonText,
  IonToast,
  useIonAlert,
} from '@ionic/react';
import {
  addOutline,
  chevronForwardOutline,
  colorPaletteOutline,
  imagesOutline,
} from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import FormError from '@/core/components/FormError';
import FieldLabel from '@/core/components/FieldLabel';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useTheme } from '@/core/contexts/ThemeContext';
import { ThemeApiService } from '@/services/api/entities/ThemeApiService';
import { ThemePickerModal } from '@/features/theming/components/ThemePickerModal';
import { IconSetPickerModal } from '@/features/theming/components/IconSetPickerModal';
import { AIModeToggle } from '@/core/components/AIModeToggle';
import { subscriptionService } from '@/core/features/subscription/services/SubscriptionService';
import { useFormValidationHighlight } from '@/core/hooks/useFormValidationHighlight';
import { Budget } from '@my-eb-app/shared/types/budget-tracker';
import type { ThemeData } from '@my-eb-app/shared/schemas/budget-tracker';
import { DateUtils, PromptGenerationService } from '@my-eb-app/shared';
import { OnboardingAnalytics } from '@/services/onboarding-analytics.service';

// AI workflow components and hooks
import { FileUploadArea } from '@/features/ai/transaction-analysis/components/FileUploadArea';
import { PromptCopySection } from '@/features/ai/transaction-analysis/components/PromptCopySection';
import { PasteResponseSection } from '@/features/ai/transaction-analysis/components/PasteResponseSection';
import { BudgetFormSection } from '@/features/ai/transaction-analysis/components/BudgetFormSection';
import { useFileHandling } from '@/features/ai/transaction-analysis/hooks/useFileHandling';
import { useWorkflowState } from '@/features/ai/transaction-analysis/hooks/useWorkflowState';
import { useAIMode } from '@/features/ai/transaction-analysis/hooks/useAIMode';
import { useAITransactionHandlers } from '@/features/ai/transaction-analysis/hooks/useAITransactionHandlers';
import { TransactionAnalysisService } from '@/features/ai/transaction-analysis/services/TransactionAnalysisService';

// Plaid Integration
import {
  PlaidAccountSelector,
  type PlaidAccountInfo,
  usePlaidAccounts,
  usePlaidLink,
  usePlaidAccess,
} from '@/features/plaid';
import type { PlaidAccount } from '@my-eb-app/shared/schemas/plaid';

import './BudgetCreateDialog.scss';

type CreationMode = 'manual' | 'ai';

interface FileSection {
  accountName: string;
  content: string;
}

interface BudgetCreateDialogProps {
  isOpen: boolean;
  onClose: () => void;
  /** Called when a budget is saved (manual mode) */
  onSave: (budget: Budget) => Promise<void>;
  /** Called when AI budget creation starts (AI mode with integrated AI) */
  onCreateBudget?: (
    budgetName: string,
    currency: string,
    themeId: string | null,
    iconSetId: string | null,
    fileSections: FileSection[],
    scheduleStartDate: string,
    plaidAccountsToLink?: PlaidAccountInfo[],
    plaidAccountIds?: string[],
  ) => Promise<void>;
  /** Whether AI is currently processing */
  aiLoading?: boolean;
  /** Message to display during AI loading */
  aiLoadingMessage?: string;
}

export const BudgetCreateDialog: React.FC<BudgetCreateDialogProps> = ({
  isOpen,
  onClose,
  onSave,
  onCreateBudget,
  aiLoading = false,
  aiLoadingMessage = '',
}) => {
  const { budgetTrackerService, setBudgetCreationSuccess } = useApp();
  const [presentAlert] = useIonAlert();
  const { applyCustomTheme, clearCustomTheme, customTheme } = useTheme();

  // Core state
  const [creationMode, setCreationMode] = useState<CreationMode>('manual');
  const [isSaving, setIsSaving] = useState(false);
  const [budgets, setBudgets] = useState<Budget[]>([]);

  // Manual mode form state
  const [formData, setFormData] = useState({ name: '', cur: 'USD' });
  const [touched, setTouched] = useState({ name: false, cur: false });
  const [isDuplicateName, setIsDuplicateName] = useState(false);
  const [themeId, setThemeId] = useState<string | null>(null);
  const [iconSetId, setIconSetId] = useState<string | null>(null);
  const [scheduleStartDate, setScheduleStartDate] = useState(
    DateUtils.toDateAtNoon(new Date()).toISOString(),
  );

  // Theme preview state
  const originalThemeRef = useRef<{
    id: string | null;
    data: ThemeData | null;
  } | null>(null);
  const themeApiRef = useRef(ThemeApiService.getInstance());
  const hasStoredOriginalTheme = useRef(false);

  // Track when we're intentionally closing (saving) to skip discard confirmation
  const isSavingRef = useRef(false);
  const [themePickerOpen, setThemePickerOpen] = useState(false);
  const [selectedThemeName, setSelectedThemeName] = useState<string | null>(
    null,
  );
  const [iconSetPickerOpen, setIconSetPickerOpen] = useState(false);
  const [selectedIconSetName, setSelectedIconSetName] = useState<string | null>(
    null,
  );

  // Plaid state — requires beta + premium (no budget check since budget doesn't exist yet)
  const { canUsePlaid } = usePlaidAccess({ requireBudgetPlaid: false });
  type TransactionSource = 'file' | 'plaid';
  const [transactionSource, setTransactionSource] =
    useState<TransactionSource>('file');
  const [selectedPlaidAccountIds, setSelectedPlaidAccountIds] = useState<
    string[]
  >([]);
  const {
    items: plaidItems,
    loading: plaidLoading,
    hasConnectedAccounts,
    refresh: refreshPlaidAccounts,
  } = usePlaidAccounts();
  const { openLink, loading: plaidLinkLoading } = usePlaidLink({
    onSuccess: refreshPlaidAccounts,
  });

  // Default to 'plaid' tab when premium beta user has connected accounts
  useEffect(() => {
    if (canUsePlaid && hasConnectedAccounts) {
      setTransactionSource('plaid');
    }
  }, [canUsePlaid, hasConnectedAccounts]);

  // Flatten active Plaid accounts for the selector
  const activePlaidAccounts: (PlaidAccount & {
    institutionName: string | null;
  })[] = React.useMemo(() => {
    return plaidItems
      .filter((item) => item.status === 'active')
      .flatMap((item) =>
        item.accounts.map((account) => ({
          ...account,
          institutionName: item.institutionName,
        })),
      );
  }, [plaidItems]);

  // AI mode state - subscribe to subscription changes for real-time updates
  const [userIsPremium, setUserIsPremium] = useState(
    subscriptionService.isPremium(),
  );
  useEffect(() => {
    const subscription = subscriptionService
      .getSubscriptionStatus()
      .subscribe((status) => {
        setUserIsPremium(status?.tier === 'premium');
      });
    return () => subscription.unsubscribe();
  }, []);

  const aiMode = useAIMode(userIsPremium);
  const workflow = useWorkflowState();
  const service = TransactionAnalysisService.getInstance();

  const {
    useIntegratedAI: hookUseIntegratedAI,
    isPremium,
    handleToggle,
  } = aiMode;

  const {
    step,
    setStep,
    generatedPrompt,
    aiResponse,
    setAiResponse,
    copied,
    setCopied,
    validationErrors,
    setValidationErrors,
    error,
    setError,
    goToPromptStep,
    goToPasteStep,
    resetWorkflow,
  } = workflow;

  // Local state to track integrated AI toggle
  const [localUseIntegratedAI, setLocalUseIntegratedAI] = useState<
    boolean | null
  >(null);
  const useIntegratedAI = localUseIntegratedAI ?? hookUseIntegratedAI;
  const effectiveUseIntegratedAI = userIsPremium ? useIntegratedAI : false;

  // File handling for AI mode
  const aiTypeForHook = effectiveUseIntegratedAI ? 'Integrated' : 'CopyPrompt';
  const fileHandling = useFileHandling(aiTypeForHook, userIsPremium);

  // AI transaction handlers
  const aiHandlers = useAITransactionHandlers({
    mode: 'budget',
    budgetTrackerService,
    setBudgetCreationSuccess,
  });

  // Subscribe to budgets for duplicate name checking
  useEffect(() => {
    const subscription = budgetTrackerService.budgets$.subscribe(
      (budgetList) => {
        setBudgets(budgetList || []);
      },
    );
    return () => subscription.unsubscribe();
  }, [budgetTrackerService]);

  // Check for duplicate name
  useEffect(() => {
    // Skip duplicate check once save is in progress — the just-created budget
    // would otherwise trigger a false-positive validation error while closing.
    if (isSavingRef.current) return;

    if (touched.name && formData.name?.trim()) {
      const duplicate = budgets.some(
        (b) => b.nm.toLowerCase() === formData.name.trim().toLowerCase(),
      );
      setIsDuplicateName(duplicate);
    } else {
      setIsDuplicateName(false);
    }
  }, [formData.name, budgets, touched.name]);

  // Store original theme when modal opens
  useEffect(() => {
    if (isOpen) {
      setIsSaving(false);
      if (!hasStoredOriginalTheme.current) {
        originalThemeRef.current = {
          id: customTheme.themeId,
          data: customTheme.themeData,
        };
        hasStoredOriginalTheme.current = true;
      }
      // Reset picker states
      setThemePickerOpen(false);
      setIconSetPickerOpen(false);
      setSelectedThemeName(null);
      setSelectedIconSetName(null);
    } else {
      hasStoredOriginalTheme.current = false;
    }
  }, [isOpen, customTheme.themeId, customTheme.themeData]);

  // Reset form when modal opens/closes
  useEffect(() => {
    if (isOpen) {
      // Reset to defaults
      // Premium users start with AI mode selected
      setCreationMode(userIsPremium ? 'ai' : 'manual');
      setFormData({ name: '', cur: 'USD' });
      setTouched({ name: false, cur: false });
      setIsDuplicateName(false);
      setThemeId(null);
      setIconSetId(null);
      setScheduleStartDate(DateUtils.toDateAtNoon(new Date()).toISOString());
      // Premium: null falls back to settings (default true), Free: explicitly OFF
      setLocalUseIntegratedAI(userIsPremium ? null : false);
      fileHandling.reset();
      resetWorkflow();
      setTransactionSource(canUsePlaid ? 'plaid' : 'file');
      setSelectedPlaidAccountIds([]);
      // Reset the saving ref for next interaction
      isSavingRef.current = false;
    }
  }, [isOpen]);

  // Theme selection handler with live preview
  const handleSelectTheme = useCallback(
    async (selectedThemeId: string | null, themeName: string | null) => {
      setThemeId(selectedThemeId);
      setSelectedThemeName(themeName);

      // Apply theme preview
      if (selectedThemeId) {
        try {
          const response = await themeApiRef.current.get(selectedThemeId);
          applyCustomTheme(selectedThemeId, response.theme.data);
        } catch (err) {
          console.error('Failed to load theme for preview:', err);
        }
      } else {
        clearCustomTheme();
      }
    },
    [applyCustomTheme, clearCustomTheme],
  );

  // Icon Set selection handler
  const handleSelectIconSet = useCallback(
    (selectedIconSetId: string | null, iconSetName: string | null) => {
      setIconSetId(selectedIconSetId);
      setSelectedIconSetName(iconSetName);
    },
    [],
  );

  // Toggle handler for AI mode
  const handleAIModeToggle = async (checked: boolean) => {
    setLocalUseIntegratedAI(checked);
    await handleToggle(checked);
  };

  // Calculate form validity
  const allFilesHaveAccountNames = fileHandling.fileNames.every((fileName) => {
    const accountName = fileHandling.accountNames[fileName];
    return accountName && accountName.trim().length > 0;
  });

  const isManualFormValid = !!formData.name.trim() && !isDuplicateName;

  const isPlaidInputValid =
    transactionSource === 'plaid' && selectedPlaidAccountIds.length > 0;
  const isFileInputValid =
    transactionSource === 'file' &&
    !!fileHandling.transactionText.trim() &&
    allFilesHaveAccountNames;

  const isAIFormValid =
    (step === 'input' &&
      (isPlaidInputValid || isFileInputValid) &&
      !!formData.name.trim() &&
      !isDuplicateName) ||
    (step === 'paste' && !!aiResponse.trim() && validationErrors.length === 0);

  const isFormValid =
    creationMode === 'manual' ? isManualFormValid : isAIFormValid;

  // Form validation highlight
  const shouldHighlight = useFormValidationHighlight(isFormValid, isOpen);

  // Handle manual save
  const handleManualSave = async () => {
    setTouched({ name: true, cur: true });

    if (!isManualFormValid) {
      return;
    }

    try {
      setIsSaving(true);

      const budgetData: Budget = {
        id: '',
        nm: formData.name.trim(),
        cur: formData.cur,
        sort: Math.max(...budgets.map((b) => b.sort ?? 0), 99) + 1,
        upd: new Date().toISOString(),
        thmId: themeId,
        icnSetId: iconSetId,
      };

      // Mark as intentionally saving to skip discard confirmation
      isSavingRef.current = true;
      onClose();

      setTimeout(() => {
        onSave(budgetData)
          .then(() => {
            // Track budget creation for onboarding analytics
            OnboardingAnalytics.trackOnboardingStep('budget_created', {
              budgetName: budgetData.nm,
            });
          })
          .catch((saveError) => {
            console.error('Background save budget failed:', saveError);
          });
      }, 50);
    } catch (saveError) {
      console.error('Error preparing save budget:', saveError);
      setIsSaving(false);
    }
  };

  // Handle AI prompt generation (BYOAI flow)
  const handleGeneratePrompt = () => {
    setTouched({ name: true, cur: false });

    if (!fileHandling.transactionText.trim()) {
      fileHandling.setError('Please upload a bank transaction file');
      return;
    }

    if (!formData.name.trim() || isDuplicateName) {
      return;
    }

    fileHandling.setError('');

    const fileSections = fileHandling.fileNames.map((fileName, index) => ({
      fileName,
      accountName:
        fileHandling.accountNames[fileName] || `Account ${index + 1}`,
      content: fileHandling.fileContents[fileName] || '',
    }));

    const prompt = PromptGenerationService.generateBudgetPromptWithContext(
      fileHandling.transactionText,
      formData.name.trim(),
      formData.cur,
      fileSections,
    );

    goToPromptStep(prompt);
  };

  // Handle AI integrated flow
  const handleIntegratedAI = async () => {
    const isPlaidPath = transactionSource === 'plaid';

    if (!isPlaidPath && !fileHandling.transactionText.trim()) {
      fileHandling.setError('Please upload a bank transaction file');
      return;
    }

    if (isPlaidPath && selectedPlaidAccountIds.length === 0) {
      return;
    }

    setTouched({ name: true, cur: false });
    if (!formData.name.trim() || isDuplicateName) {
      return;
    }

    fileHandling.setError('');
    setError('');

    // Mark as intentionally saving to skip discard confirmation
    isSavingRef.current = true;

    if (onCreateBudget) {
      // Build Plaid account info for linking after creation
      const plaidAccountsToLink: PlaidAccountInfo[] | undefined = isPlaidPath
        ? selectedPlaidAccountIds.map((id) => {
            const account = activePlaidAccounts.find((a) => a.id === id);
            return {
              plaidAccountId: id,
              accountName: account?.name ?? 'Bank Account',
              institutionName: account?.institutionName ?? null,
            };
          })
        : undefined;

      const fileSections = isPlaidPath
        ? []
        : fileHandling.fileNames.map((fileName) => ({
            accountName:
              fileHandling.accountNames[fileName] ||
              `Account ${fileHandling.fileNames.indexOf(fileName) + 1}`,
            content: fileHandling.fileContents[fileName] || '',
          }));

      try {
        await onCreateBudget(
          formData.name.trim(),
          formData.cur,
          themeId,
          iconSetId,
          fileSections,
          scheduleStartDate,
          plaidAccountsToLink,
          isPlaidPath ? selectedPlaidAccountIds : undefined,
        );

        // Close dialog after AI processing completes
        if (onClose) {
          onClose();
        }
      } catch (e) {
        // Reset save flag so a subsequent cancel restores the original
        // theme. Without this, handleClose would skip restoration and leave
        // the preview palette stuck.
        isSavingRef.current = false;
        throw e;
      }
    }
  };

  // Handle AI response change (BYOAI paste step)
  const handleAIResponseChange = (value: string) => {
    setAiResponse(value);
    setError('');
    setValidationErrors([]);
    aiHandlers.setValidationErrors([]);

    if (!value.trim()) {
      return;
    }

    const expectedAccountNames = fileHandling.fileNames.map(
      (fileName) =>
        fileHandling.accountNames[fileName] ||
        `Account ${fileHandling.fileNames.indexOf(fileName) + 1}`,
    );

    const result = service.validateAIResponse(
      value,
      expectedAccountNames,
      formData.name.trim(),
      formData.cur,
    );

    if (result.data) {
      const cleanedJson = JSON.stringify(result.data, null, 2);
      setAiResponse(cleanedJson);
      setValidationErrors([]);
    } else {
      setValidationErrors(result.errors || ['Invalid format']);
    }
  };

  // Handle process response (BYOAI paste step)
  const handleProcessResponse = async () => {
    setError('');
    setValidationErrors([]);
    aiHandlers.setValidationErrors([]);

    const expectedAccountNames = fileHandling.fileNames.map(
      (fileName) =>
        fileHandling.accountNames[fileName] ||
        `Account ${fileHandling.fileNames.indexOf(fileName) + 1}`,
    );

    const result = service.validateAIResponse(
      aiResponse,
      expectedAccountNames,
      formData.name.trim(),
      formData.cur,
    );

    if (!result.data) {
      setValidationErrors(result.errors || ['Invalid format']);
      return;
    }

    aiHandlers.handleTransactionsAnalyzed(result.data);
  };

  // Handle copy prompt (BYOAI prompt step)
  const handleCopyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(generatedPrompt);
      setCopied(true);
      setTimeout(() => setCopied(false), 3000);
      setTimeout(() => goToPasteStep(), 1500);
    } catch {
      setError('Failed to copy to clipboard');
    }
  };

  // Handle copy errors (BYOAI paste step)
  const handleCopyErrors = async () => {
    const allErrors = [...validationErrors, ...aiHandlers.validationErrors];
    const errorText =
      PromptGenerationService.generateErrorCorrectionPrompt(allErrors);

    try {
      await navigator.clipboard.writeText(errorText);
      setCopied(true);
      setTimeout(() => setCopied(false), 3000);
    } catch {
      setError('Failed to copy errors to clipboard');
    }
  };

  // Handle save button click
  const handleSave = () => {
    if (creationMode === 'manual') {
      handleManualSave();
    } else if (effectiveUseIntegratedAI) {
      handleIntegratedAI();
    } else if (step === 'paste') {
      handleProcessResponse();
    } else {
      handleGeneratePrompt();
    }
  };

  // Navigation for BYOAI flow
  const showBackButton =
    creationMode === 'ai' && !effectiveUseIntegratedAI && step !== 'input';
  const showNextButton =
    creationMode === 'ai' && !effectiveUseIntegratedAI && step !== 'paste';
  const hideSaveButton =
    creationMode === 'ai' && !effectiveUseIntegratedAI && step !== 'paste';

  const handleNext = () => {
    if (step === 'input') {
      handleGeneratePrompt();
    } else if (step === 'prompt') {
      goToPasteStep();
    }
  };

  const handleBack = () => {
    if (step === 'paste') {
      setStep('prompt');
      setAiResponse('');
      setError('');
      setValidationErrors([]);
    } else if (step === 'prompt') {
      setStep('input');
      setCopied(false);
    }
  };

  // Handle close with theme restoration
  const handleClose = () => {
    // Restore original theme only when the user cancels. On a successful
    // save (isSavingRef set in handleCreateDialogSave / handleIntegratedAI),
    // the new budget's useBudgetTheme has already applied the correct theme
    // (or cleared it for default). Restoring the original here would
    // overwrite that with the previously-selected budget's theme and cause
    // a stale-palette flash that only a manual refresh clears.
    if (originalThemeRef.current && !isSavingRef.current) {
      applyCustomTheme(
        originalThemeRef.current.id,
        originalThemeRef.current.data,
      );
    }
    onClose();
  };

  // Confirm discard changes
  const confirmDiscard = useCallback(async (): Promise<boolean> => {
    // If we're intentionally saving, skip the confirmation
    if (isSavingRef.current) {
      return true;
    }

    const hasDirtyManual =
      creationMode === 'manual' && formData.name.trim().length > 0;
    const hasDirtyAI =
      creationMode === 'ai' &&
      (formData.name.trim().length > 0 ||
        fileHandling.fileNames.length > 0 ||
        aiResponse.trim().length > 0);

    if (!hasDirtyManual && !hasDirtyAI) return true;

    return new Promise((resolve) => {
      presentAlert({
        header: 'Discard Changes?',
        message:
          'You have unsaved changes. Are you sure you want to discard them?',
        buttons: [
          { text: 'Cancel', role: 'cancel', handler: () => resolve(false) },
          {
            text: 'Discard',
            role: 'destructive',
            handler: () => resolve(true),
          },
        ],
      });
    });
  }, [
    creationMode,
    formData.name,
    fileHandling.fileNames,
    aiResponse,
    presentAlert,
  ]);

  // Calculate save disabled state
  const isSaveDisabled =
    creationMode === 'manual' ? isSaving || !isManualFormValid : !isAIFormValid;

  return (
    <StandardModalLayout
      title="Create Budget"
      isOpen={isOpen}
      onClose={handleClose}
      onSave={handleSave}
      saveDisabled={isSaveDisabled}
      hideSave={hideSaveButton}
      onNext={showNextButton ? handleNext : undefined}
      nextDisabled={step === 'input' && !isAIFormValid}
      onBack={showBackButton ? handleBack : undefined}
      highlightSave={shouldHighlight && !hideSaveButton}
      highlightNext={shouldHighlight && showNextButton}
      canDismiss={confirmDiscard}
      isLoading={aiLoading}
      loadingIndicator={aiLoading ? 'ai-pig' : 'spinner'}
      loadingMessage={aiLoading ? aiLoadingMessage : undefined}
      loadingSubtext={aiLoading ? 'Usually takes 1-2 minutes' : undefined}
      asyncTimeout={aiLoading ? 150000 : 5000}
    >
      <IonContent className="budget-create-dialog-content">
        {/* Mode Selector */}
        <IonSegment
          value={creationMode}
          onIonChange={(e) => {
            const newMode = e.detail.value as CreationMode;
            setCreationMode(newMode);
            // Reset form when switching modes
            setTouched({ name: false, cur: false });
            if (newMode === 'ai') {
              setStep('input');
              setAiResponse('');
              setValidationErrors([]);
            }
          }}
          className="mode-segment"
        >
          <IonSegmentButton value="manual">
            <IonLabel>Manual</IonLabel>
          </IonSegmentButton>
          <IonSegmentButton value="ai">
            <IonLabel>AI Generated</IonLabel>
          </IonSegmentButton>
        </IonSegment>

        {/* Manual Mode Content */}
        {creationMode === 'manual' && (
          <div className="manual-mode-content">
            <IonItem lines="inset">
              <div style={{ width: '100%' }}>
                <FieldLabel label="Name" required />
                <IonInput
                  className="no-underline"
                  value={formData.name}
                  onIonInput={(e) => {
                    setFormData((prev) => ({
                      ...prev,
                      name: e.detail.value?.slice(0, 50) ?? '',
                    }));
                    setTouched((prev) => ({ ...prev, name: true }));
                  }}
                  maxlength={50}
                  placeholder="Enter budget name"
                  required
                  disabled={isSaving}
                  autofocus
                  autocorrect="off"
                  autocapitalize="off"
                />
                <FormError
                  message={
                    !formData.name.trim()
                      ? 'Required'
                      : isDuplicateName
                        ? `A budget named "${formData.name.trim()}" already exists`
                        : ''
                  }
                  show={
                    touched.name && (!formData.name.trim() || isDuplicateName)
                  }
                />
              </div>
            </IonItem>

            {/* Theme Selection */}
            <IonItem
              lines="inset"
              button
              detail={false}
              onClick={() => setThemePickerOpen(true)}
              disabled={isSaving}
            >
              <div
                style={{
                  height: '5em',
                  width: '100%',
                  display: 'flex',
                  gap: '16px',
                  alignItems: 'center',
                }}
              >
                <Icon
                  ionIcon={colorPaletteOutline}
                  color="var(--ion-color-primary)"
                />
                <IonLabel style={{ flex: 1 }}>Theme</IonLabel>
                <IonNote
                  slot="end"
                  style={{ display: 'flex', alignItems: 'center', gap: '4px' }}
                >
                  {selectedThemeName || (themeId ? 'Custom' : 'Default')}
                  <Icon ionIcon={chevronForwardOutline} />
                </IonNote>
              </div>
            </IonItem>

            {/* Icon Set Selection */}
            <IonItem
              lines="none"
              button
              detail={false}
              onClick={() => setIconSetPickerOpen(true)}
              disabled={isSaving}
            >
              <div
                style={{
                  height: '5em',
                  width: '100%',
                  display: 'flex',
                  gap: '16px',
                  alignItems: 'center',
                }}
              >
                <Icon
                  ionIcon={imagesOutline}
                  color="var(--ion-color-primary)"
                />
                <IonLabel style={{ flex: 1 }}>Icon Set</IonLabel>
                <IonNote
                  slot="end"
                  style={{ display: 'flex', alignItems: 'center', gap: '4px' }}
                >
                  {selectedIconSetName || (iconSetId ? 'Custom' : 'Default')}
                  <Icon ionIcon={chevronForwardOutline} />
                </IonNote>
              </div>
            </IonItem>
          </div>
        )}

        {/* AI Mode Content */}
        {creationMode === 'ai' && (
          <div className="ai-mode-content">
            {/* Show AI Mode Toggle only on first step */}
            {step === 'input' && (
              <AIModeToggle
                label="AI Mode"
                isPremium={isPremium}
                useIntegratedAI={useIntegratedAI}
                onToggle={handleAIModeToggle}
                onCancelPremiumGate={() => setLocalUseIntegratedAI(false)}
              />
            )}

            {/* Show content only if premium gate is not active */}
            {!(useIntegratedAI && !isPremium) && (
              <>
                {effectiveUseIntegratedAI || step === 'input' ? (
                  <div>
                    <BudgetFormSection
                      mode="budget"
                      formData={formData}
                      touched={touched}
                      isDuplicateName={isDuplicateName}
                      scheduleStartDate={scheduleStartDate}
                      themeId={themeId}
                      iconSetId={iconSetId}
                      onFormChange={(field, value) => {
                        setFormData((prev) => ({ ...prev, [field]: value }));
                        if (field === 'name') {
                          setTouched((prev) => ({ ...prev, name: true }));
                        }
                      }}
                      onThemeIdChange={setThemeId}
                      onIconSetIdChange={setIconSetId}
                      onFieldBlur={(field) =>
                        setTouched((prev) => ({ ...prev, [field]: true }))
                      }
                      onScheduleStartDateChange={setScheduleStartDate}
                    />

                    {/* Transaction source toggle (Plaid or file upload) — Plaid tab requires beta + premium */}
                    {step === 'input' &&
                      effectiveUseIntegratedAI &&
                      canUsePlaid && (
                        <IonSegment
                          value={transactionSource}
                          onIonChange={(e) =>
                            setTransactionSource(
                              e.detail.value as TransactionSource,
                            )
                          }
                          style={{ marginBottom: '1rem' }}
                        >
                          <IonSegmentButton value="plaid">
                            <IonLabel>Connect Bank</IonLabel>
                          </IonSegmentButton>
                          <IonSegmentButton value="file">
                            <IonLabel>Upload File</IonLabel>
                          </IonSegmentButton>
                        </IonSegment>
                      )}

                    {transactionSource === 'plaid' &&
                    effectiveUseIntegratedAI &&
                    step === 'input' ? (
                      <div className="plaid-account-selection">
                        {plaidLoading ? (
                          <IonSpinner />
                        ) : hasConnectedAccounts ? (
                          <>
                            <PlaidAccountSelector
                              accounts={activePlaidAccounts}
                              selectedIds={selectedPlaidAccountIds}
                              onSelectionChange={setSelectedPlaidAccountIds}
                              maxSelections={5}
                              onAddBank={openLink}
                              addBankLoading={plaidLinkLoading}
                            />
                          </>
                        ) : (
                          <div style={{ textAlign: 'center', padding: '1rem' }}>
                            <IonText color="medium">
                              <p>No bank accounts connected yet.</p>
                            </IonText>
                            <IonButton
                              onClick={openLink}
                              disabled={plaidLinkLoading}
                            >
                              <IonIcon icon={addOutline} slot="start" />
                              Connect Bank
                            </IonButton>
                          </div>
                        )}
                      </div>
                    ) : (
                      <FileUploadArea
                        fileNames={fileHandling.fileNames}
                        fileSizes={fileHandling.fileSizes}
                        accountNames={fileHandling.accountNames}
                        budgetAccounts={undefined}
                        mode="budget"
                        useIntegratedAI={effectiveUseIntegratedAI}
                        userIsPremium={userIsPremium}
                        isDragging={fileHandling.isDragging}
                        error={fileHandling.error}
                        onFileSelect={(files, append) =>
                          fileHandling.handleFileSelect(
                            files,
                            append,
                            'budget',
                            undefined,
                          )
                        }
                        onRemoveFile={fileHandling.handleRemoveFile}
                        onAccountNameChange={(fileName, value) =>
                          fileHandling.setAccountNames((prev) => ({
                            ...prev,
                            [fileName]: value,
                          }))
                        }
                        onDragOver={fileHandling.handleDragOver}
                        onDragLeave={fileHandling.handleDragLeave}
                        onDrop={fileHandling.handleDrop}
                      />
                    )}
                  </div>
                ) : step === 'prompt' ? (
                  <PromptCopySection
                    generatedPrompt={generatedPrompt}
                    copied={copied}
                    onCopy={handleCopyPrompt}
                  />
                ) : (
                  <PasteResponseSection
                    aiResponse={aiResponse}
                    validationErrors={[
                      ...validationErrors,
                      ...aiHandlers.validationErrors,
                    ]}
                    error={error || fileHandling.error || aiHandlers.error}
                    copied={copied}
                    onCopyErrors={handleCopyErrors}
                    onResponseChange={handleAIResponseChange}
                  />
                )}
              </>
            )}
          </div>
        )}

        {/* Error/Success Toasts */}
        <IonToast
          isOpen={!!error || !!aiHandlers.error}
          onDidDismiss={() => {
            setError('');
            aiHandlers.setError('');
          }}
          message={error || aiHandlers.error}
          duration={5000}
          color="danger"
        />
        <IonToast
          isOpen={!!aiHandlers.successMessage}
          onDidDismiss={() => aiHandlers.setSuccessMessage('')}
          message={aiHandlers.successMessage}
          duration={5000}
          color="success"
        />
      </IonContent>

      {/* Picker Modals */}
      <ThemePickerModal
        isOpen={themePickerOpen}
        selectedId={themeId}
        onSelect={handleSelectTheme}
        onClose={() => setThemePickerOpen(false)}
      />
      <IconSetPickerModal
        isOpen={iconSetPickerOpen}
        selectedId={iconSetId}
        onSelect={handleSelectIconSet}
        onClose={() => setIconSetPickerOpen(false)}
      />
    </StandardModalLayout>
  );
};
